import type { ExtractedFact } from "./types";
import { clean, decodeEntities, jstInstant, normalizeDateValue, resolveUrl } from "./util";

/**
 * J9: NPO・地域団体の募集ページ。
 * 抽出器は「その時点でページに載っている募集の全部」を毎回返す。
 * 差分や新着だけを返すと ingest 側の gone_at 判定が壊れるため。
 */
export const J9_CATEGORY = "ボランティア募集";

export const J9_HICE_URL = "https://www.hi-hice.jp/ja-easy/for-supporter/volunteer/registration/";
export const J9_SANCTUARY_URL = "https://www.sanctuarynpo.jp/activity/";
export const J9_EXOTIC_CLUB_URL = "https://exoticclub.jimdofree.com/";
export const J9_NPOCKET_URL = "http://www.n-pocket.jp/contribution/";
export const J9_CSLETS_URL = "https://cslets.net/wp/wp-json/wp/v2/news?news-category=9&per_page=100";
export const J9_HAMASVG_URL = "http://www.hama-svg.jp/index-2.html";
export const J9_EVENT_MEDIC_URL = "https://www.event-medic.jp/home/recruit/volunteers/";
export const J9_NORDERSTADT_URL =
  "https://svnorderstadt.jp/%e3%82%b5%e3%83%83%e3%82%ab%e3%83%bc%e3%81%ab%e9%96%a2%e3%81%99%e3%82%8b%e4%ba%8b%e6%a5%ad/";

const VENUE_ADDRESS = "静岡県浜松市";

const jstToday = (iso: string): string => new Date(Date.parse(iso) + 9 * 3600_000).toISOString().slice(0, 10);

function pathOf(url: string): string {
  try {
    return new URL(url).pathname;
  } catch {
    return url;
  }
}

function stripHtml(html: string): string {
  const withoutRuby = html
    .replace(/<rp\b[^>]*>[\s\S]*?<\/rp>/giu, "")
    .replace(/<rt\b[^>]*>[\s\S]*?<\/rt>/giu, "")
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/giu, " ")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/giu, " ");
  const withBreaks = withoutRuby
    .replace(/<br\s*\/?>/giu, " ")
    .replace(/<\/(?:p|div|li|ul|ol|h[1-6]|tr|td|th|dt|dd|section|article|table|blockquote|figure)>/giu, " ");
  return decodeEntities(withBreaks.replace(/<[^>]+>/gu, ""))
    .replace(/&nbsp;/giu, " ")
    .replace(/\s+/gu, " ")
    .trim();
}

const ISO_DATE_RE = /(\d{4})\s*[年/.-]\s*(\d{1,2})\s*[月/.-]\s*(\d{1,2})\s*日?/u;
const ERA_DATE_RE = /(?:令和|R)\s*(\d{1,2}|元)\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日/u;

function toDate(year: number, month: number, day: number): string | null {
  if (!Number.isFinite(year) || month < 1 || month > 12 || day < 1 || day > 31) return null;
  return jstInstant(String(year), String(month), String(day));
}

function parseDateIn(text: string): string | null {
  const iso = ISO_DATE_RE.exec(text);
  if (iso) return toDate(Number(iso[1]), Number(iso[2]), Number(iso[3]));
  const era = ERA_DATE_RE.exec(text);
  if (era) {
    const year = 2018 + (era[1] === "元" ? 1 : Number(era[1]));
    return toDate(year, Number(era[2]), Number(era[3]));
  }
  return null;
}

const DEADLINE_LABEL_RE = /(?:申込(?:み)?|応募|受付|募集)?\s*締切|締め切り|申込期限|応募期限|受付期限/u;

function findDeadline(text: string): string | null {
  const label = DEADLINE_LABEL_RE.exec(text);
  if (!label) return null;
  const afterLabel = text.slice(label.index + label[0].length, label.index + label[0].length + 60);
  const after = parseDateIn(afterLabel);
  if (after) return after;
  const beforeLabel = text.slice(Math.max(0, label.index - 40), label.index);
  return parseDateIn(beforeLabel);
}

interface FactInput {
  sourceId: string;
  externalRef: string;
  url: string;
  title: string;
  fetchedAt: string;
  organizerName: string;
  startsAt?: string;
  deadline?: string | null;
  venueName?: string | null;
}

function buildFact(input: FactInput): ExtractedFact {
  return {
    kind: "job",
    source_id: input.sourceId,
    external_ref: input.externalRef,
    url: input.url,
    title: input.title,
    starts_at: input.startsAt ?? jstToday(input.fetchedAt),
    ends_at: null,
    all_day: true,
    venue_name: input.venueName ?? null,
    venue_address: VENUE_ADDRESS,
    lat: null,
    lng: null,
    organizer_name: input.organizerName,
    category: J9_CATEGORY,
    apply_required: true,
    apply_deadline: input.deadline ?? null,
    fetched_at: input.fetchedAt,
  };
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** J9-01 浜松国際交流協会（HICE）: 6つの専門ボランティア・バンクがそれぞれ1件。 */
export async function extractHiceVolunteerBanks(
  body: string,
  sourceId: string,
  fetchedAt: string,
): Promise<ExtractedFact[]> {
  const facts: ExtractedFact[] = [];
  const seen = new Set<string>();
  const base = pathOf(J9_HICE_URL);
  const headingRe = /<h4[^>]*>([\s\S]*?)<\/h4>/giu;
  for (let match = headingRe.exec(body); match; match = headingRe.exec(body)) {
    const heading = stripHtml(match[1]!);
    if (!heading.includes("ボランティア")) continue;
    const numbered = /^(\d+)\s*[.．、]\s*(.+)$/u.exec(heading);
    if (!numbered) continue;
    const title = clean(numbered[2], 200);
    if (!title) continue;
    const externalRef = `${base}#bank-${numbered[1]}`;
    if (seen.has(externalRef)) continue;
    seen.add(externalRef);
    facts.push(
      buildFact({
        sourceId,
        externalRef,
        url: J9_HICE_URL,
        title,
        fetchedAt,
        organizerName: "浜松国際交流協会（HICE）",
      }),
    );
  }
  return facts;
}

/** J9-02 サンクチュアリNPO: 「〜へのお誘い」セクション内の各募集項目。 */
export async function extractSanctuaryActivity(
  body: string,
  sourceId: string,
  fetchedAt: string,
): Promise<ExtractedFact[]> {
  const facts: ExtractedFact[] = [];
  const seen = new Set<string>();
  const base = pathOf(J9_SANCTUARY_URL);

  const sections: Array<{ start: number; end: number; title: string }> = [];
  const sectionRe = /<h3[^>]*class="[^"]*icon_tl[^"]*"[^>]*>([\s\S]*?)<\/h3>/giu;
  for (let match = sectionRe.exec(body); match; match = sectionRe.exec(body)) {
    sections.push({
      start: match.index,
      end: match.index + match[0].length,
      title: stripHtml(match[1]!),
    });
  }

  for (let i = 0; i < sections.length; i += 1) {
    const section = sections[i]!;
    if (!/お誘い/u.test(section.title)) continue;
    const chunk = body.slice(section.end, sections[i + 1]?.start ?? body.length);
    const itemRe = /<h4[^>]*class="[^"]*tl_sub[^"]*"[^>]*>([\s\S]*?)<\/h4>/giu;
    for (let item = itemRe.exec(chunk); item; item = itemRe.exec(chunk)) {
      const title = clean(stripHtml(item[1]!), 200);
      if (!title) continue;
      const externalRef = `${base}#${title}`;
      if (seen.has(externalRef)) continue;
      seen.add(externalRef);
      const itemChunk = stripHtml(chunk.slice(item.index, item.index + 2500));
      facts.push(
        buildFact({
          sourceId,
          externalRef,
          url: J9_SANCTUARY_URL,
          title,
          fetchedAt,
          organizerName: "サンクチュアリエヌピーオー",
          deadline: findDeadline(itemChunk),
        }),
      );
    }
  }
  return facts;
}

/** J9-03 認定NPO法人魅惑的倶楽部: トップページのニュース見出しのうち募集に関するもの。 */
export async function extractExoticClubNews(
  body: string,
  sourceId: string,
  fetchedAt: string,
): Promise<ExtractedFact[]> {
  const facts: ExtractedFact[] = [];
  const seen = new Set<string>();
  const base = pathOf(J9_EXOTIC_CLUB_URL);

  const headers: Array<{ start: number; end: number; id: string; title: string }> = [];
  const headerRe = /<h([1-6])[^>]*id="(cc-m-header-[^"]+)"[^>]*>([\s\S]*?)<\/h\1>/giu;
  for (let match = headerRe.exec(body); match; match = headerRe.exec(body)) {
    headers.push({
      start: match.index,
      end: match.index + match[0].length,
      id: match[2]!,
      title: stripHtml(match[3]!),
    });
  }

  for (let i = 0; i < headers.length; i += 1) {
    const header = headers[i]!;
    if (!header.title || !/募集/u.test(header.title)) continue;
    if (/^(?:最新ニュース|お知らせ)$/u.test(header.title)) continue;
    const externalRef = `${base}#${header.id}`;
    if (seen.has(externalRef)) continue;
    seen.add(externalRef);
    const chunk = stripHtml(body.slice(header.end, headers[i + 1]?.start ?? Math.min(body.length, header.end + 8000)));
    facts.push(
      buildFact({
        sourceId,
        externalRef,
        url: J9_EXOTIC_CLUB_URL,
        title: header.title,
        fetchedAt,
        organizerName: "認定NPO法人魅惑的倶楽部",
        deadline: findDeadline(chunk),
      }),
    );
  }
  return facts;
}

/** J9-04 浜松NPOネットワークセンター（N-Pocket）: ボランティアの関わり方と会員募集。 */
export async function extractNPocketContribution(
  body: string,
  sourceId: string,
  fetchedAt: string,
): Promise<ExtractedFact[]> {
  const facts: ExtractedFact[] = [];
  const seen = new Set<string>();
  const base = pathOf(J9_NPOCKET_URL);

  const headingRe = /<h2[^>]*>([\s\S]*?)<\/h2>/giu;
  for (let match = headingRe.exec(body); match; match = headingRe.exec(body)) {
    const title = clean(stripHtml(match[1]!), 200);
    if (!title) continue;
    const isVolunteer = /ボランティア/u.test(title) && !/他の活動/u.test(title);
    const isMember = /会員/u.test(title) && /(なりませんか|募集|募集中|入会)/u.test(title);
    if (!isVolunteer && !isMember) continue;
    const externalRef = `${base}#${title}`;
    if (seen.has(externalRef)) continue;
    seen.add(externalRef);
    facts.push(
      buildFact({
        sourceId,
        externalRef,
        url: J9_NPOCKET_URL,
        title,
        fetchedAt,
        organizerName: "浜松NPOネットワークセンター（N-Pocket）",
      }),
    );
  }
  return facts;
}

const CSLETS_RECRUITMENT_TERM_ID = 9;

/** J9-05 クリエイティブサポートレッツ: WP REST の RECRUITMENT カテゴリ記事。 */
export async function extractCsletsRecruitment(
  body: string,
  sourceId: string,
  fetchedAt: string,
): Promise<ExtractedFact[]> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body.replace(/^\uFEFF/, ""));
  } catch {
    return [];
  }
  if (!Array.isArray(parsed) || parsed.length === 0) return [];

  const facts: ExtractedFact[] = [];
  const seen = new Set<string>();

  for (const item of parsed) {
    if (!isRecord(item)) continue;
    const rawTitle = isRecord(item.title) ? item.title.rendered : undefined;
    if (typeof rawTitle !== "string") continue;
    const title = clean(stripHtml(rawTitle), 200);
    const url = resolveUrl(item.link, J9_CSLETS_URL);
    if (!title || !url) continue;

    const terms = item["news-category"];
    if (Array.isArray(terms) && terms.length > 0) {
      const inRecruitment = terms.some((term) => Number(term) === CSLETS_RECRUITMENT_TERM_ID);
      if (!inRecruitment) continue;
    }

    const externalRef =
      typeof item.id === "number" && Number.isFinite(item.id)
        ? String(item.id)
        : clean(item.id, 200) ?? clean(item.slug, 200) ?? url;
    if (seen.has(externalRef)) continue;
    seen.add(externalRef);

    const postedAt = normalizeDateValue(item.date);
    facts.push(
      buildFact({
        sourceId,
        externalRef,
        url,
        title,
        fetchedAt,
        startsAt: postedAt?.value,
        organizerName: "認定NPO法人クリエイティブサポートレッツ",
      }),
    );
  }
  return facts;
}

/** J9-06 浜松観光ボランティアガイドの会: 新人養成講座の募集告知（あれば期限も）。 */
export async function extractHamaSvgTraining(
  body: string,
  sourceId: string,
  fetchedAt: string,
): Promise<ExtractedFact[]> {
  const text = stripHtml(body);
  const key = "新人養成講座";
  let found = -1;
  for (let index = text.indexOf(key); index >= 0; index = text.indexOf(key, index + key.length)) {
    const window = text.slice(Math.max(0, index - 120), index + key.length + 320);
    if (/募集/u.test(window)) {
      found = index;
      break;
    }
  }
  if (found < 0) return [];

  let title: string | null = null;
  const headingRe = /<h([1-4])[^>]*>([\s\S]*?)<\/h\1>/giu;
  for (let match = headingRe.exec(body); match; match = headingRe.exec(body)) {
    const heading = stripHtml(match[2]!);
    if (heading.includes(key) && /募集/u.test(heading)) {
      title = clean(heading, 200);
      break;
    }
  }
  if (!title) {
    for (let match = headingRe.exec(body); match; match = headingRe.exec(body)) {
      const heading = stripHtml(match[2]!);
      if (heading.includes(key)) {
        title = clean(heading, 200);
        break;
      }
    }
  }

  const window = text.slice(Math.max(0, found - 160), found + key.length + 400);
  return [
    buildFact({
      sourceId,
      externalRef: `${pathOf(J9_HAMASVG_URL)}#yousei-kouza`,
      url: J9_HAMASVG_URL,
      title: title ?? "はままつ案内人 新人養成講座 受講者募集",
      fetchedAt,
      organizerName: "浜松観光ボランティアガイドの会",
      deadline: findDeadline(window),
    }),
  ];
}

/** J9-07 イベントメディック: ボランティア募集ページの要項を1件。 */
export async function extractEventMedicVolunteers(
  body: string,
  sourceId: string,
  fetchedAt: string,
): Promise<ExtractedFact[]> {
  const headings: string[] = [];
  const headingRe = /<h([1-4])[^>]*>([\s\S]*?)<\/h\1>/giu;
  for (let match = headingRe.exec(body); match; match = headingRe.exec(body)) {
    const heading = stripHtml(match[2]!);
    if (heading) headings.push(heading);
  }
  const volunteerHeading = headings.find((heading) => /ボランティア募集/u.test(heading));
  const hasRequirements = headings.some((heading) => /募集要項/u.test(heading));
  if (!volunteerHeading && !(hasRequirements && /ボランティア/u.test(stripHtml(body)))) return [];

  return [
    buildFact({
      sourceId,
      externalRef: `${pathOf(J9_EVENT_MEDIC_URL)}#volunteer`,
      url: J9_EVENT_MEDIC_URL,
      title: clean(volunteerHeading ?? "ボランティア募集", 200) ?? "ボランティア募集",
      fetchedAt,
      organizerName: "一般社団法人イベントメディック",
      deadline: findDeadline(stripHtml(body)),
    }),
  ];
}

const PLAYER_CALL_RE =
  /(?:選手|スタッフ|メンバー|部員|プレーヤー)[^。！\n]{0,30}(?:募集|募集中|募集します|セレクション|随時受付)/u;
const PLAYER_CALL_RE_2 =
  /(?:募集|募集中|セレクション)[^。！\n]{0,30}(?:選手|スタッフ|メンバー|部員|プレーヤー)/u;

/** J9-08 SV Norderstadt: 選手・スタッフ募集の呼びかけが有る時だけ1件。無ければ0件。 */
export async function extractNorderstadtRecruit(
  body: string,
  sourceId: string,
  fetchedAt: string,
): Promise<ExtractedFact[]> {
  const text = stripHtml(body);
  const call = PLAYER_CALL_RE.exec(text) ?? PLAYER_CALL_RE_2.exec(text);
  if (!call) return [];

  let title: string | null = null;
  const headingRe = /<h([1-4])[^>]*>([\s\S]*?)<\/h\1>/giu;
  for (let match = headingRe.exec(body); match; match = headingRe.exec(body)) {
    const heading = stripHtml(match[2]!);
    if (!/(選手|スタッフ|メンバー)/u.test(heading) || !/募集/u.test(heading)) continue;
    title = clean(heading, 200);
    break;
  }

  const window = text.slice(Math.max(0, call.index - 120), call.index + call[0].length + 240);
  return [
    buildFact({
      sourceId,
      externalRef: `${pathOf(J9_NORDERSTADT_URL)}#recruit`,
      url: J9_NORDERSTADT_URL,
      title: title ?? "選手・スタッフ募集",
      fetchedAt,
      organizerName: "NPO法人SV norderstadt",
      venueName: "浜松市北区",
      deadline: findDeadline(window),
    }),
  ];
}

export type J9Extractor = (body: string, sourceId: string, fetchedAt: string) => Promise<ExtractedFact[]>;

export const J9_SOURCE_ADAPTERS: Record<string, { url: string; extract: J9Extractor }> = {
  "J9-01": { url: J9_HICE_URL, extract: extractHiceVolunteerBanks },
  "J9-02": { url: J9_SANCTUARY_URL, extract: extractSanctuaryActivity },
  "J9-03": { url: J9_EXOTIC_CLUB_URL, extract: extractExoticClubNews },
  "J9-04": { url: J9_NPOCKET_URL, extract: extractNPocketContribution },
  "J9-05": { url: J9_CSLETS_URL, extract: extractCsletsRecruitment },
  "J9-06": { url: J9_HAMASVG_URL, extract: extractHamaSvgTraining },
  "J9-07": { url: J9_EVENT_MEDIC_URL, extract: extractEventMedicVolunteers },
  "J9-08": { url: J9_NORDERSTADT_URL, extract: extractNorderstadtRecruit },
};
