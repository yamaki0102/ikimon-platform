import type { Env } from "./core/env";
import { escapeHtml, json } from "./core/http";
import { renderZukanCommonShell } from "./zukanLibraryAndProfile";
import { jstYearFromMs, parseLibraryV2SearchToken } from "./zukanLibraryV2";
import { publicReadmodelGateSql } from "./publicSafetyGate";
import { isWeakTaxonLabel, NEUTRAL_TAXON_FALLBACK_JA, resolveTaxonNamesForObservations } from "./taxonNameResolver";
import { isTestTaxonLabel } from "./zukanSearchPromptAndSuggest";
import { listSearchPeople } from "./searchPeople";
import { SEO_DEFAULT_ORIGIN, shell, tr } from "./invasiveMapV1";
import { isWithheldTaxonLabel, loadWithheldTaxonKeys } from "./taxonWithheld";
import { taxaGroupLabel } from "./zukanTaxaView";
import { resolveTaxonGroups } from "./zukanMapTaxonGroup";
import {
  EXPLORE_UI_CSS,
  PLACE_SEARCH_SELECT,
  PLACE_SEARCH_SELECT_WITH_SUMMARY,
  RECORD_THUMB_SQL,
  SEARCH_ICON_CALENDAR,
  ZUKAN_SEARCH_CSS,
  displayRecordName,
  formatShortDate,
  mapPlaceSearchRow,
  renderExploreSignupBand,
  renderExploreThumb,
  renderSearchBar,
  renderSearchEmptyIcon,
  renderSearchHead,
  renderSearchRow,
  thumbUrlOf,
  type PlaceSearchInfo,
} from "./zukanSearchUi";

export type SearchV2Lang = "ja" | "en" | "es" | "pt-br";
export type SearchV2Type = "all" | "places" | "events" | "records" | "species";
type SessionLike = { userId: string; displayName?: string | null; banned?: boolean; hasAvatar?: boolean } | null;
type Db = Env["OBS_DB"];
type YearMonth = { year: number; month: number };

export type SearchV2Parsed = {
  raw: string;
  textTokens: string[];
  seasonLabels: string[];
  temporal: Array<(obs: YearMonth | null) => boolean>;
};

export type SearchV2Suggestion = { kind: "species" | "place" | "event" | "person"; label: string; href: string; meta: string };

const ICON_PIN = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21s-7-6.2-7-11.5a7 7 0 1 1 14 0C19 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/></svg>';
const ICON_LEAF = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 19c0-8 5-13 14-14 0 9-5 14-13 14"/><path d="M5 19 13 11"/></svg>';
const ICON_PERSON = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="3.6"/><path d="M5 19.5c1.2-3.2 3.8-4.8 7-4.8s5.8 1.6 7 4.8"/>';
const ICON_SEARCH_SMALL = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6.5"/><path d="m16 16 4.5 4.5"/></svg>';

export const ZUKAN_SEARCH_V2_CSS = `
.zs-axis{margin-top:26px}
.zs-axis-head{display:flex;align-items:baseline;gap:8px;margin:0 0 4px}
.zs-axis-head h2{font-size:19px;font-weight:800;color:#17211B;margin:0}
.zs-axis-head .en{font-size:11px;font-weight:700;letter-spacing:.14em;color:#8A948C}
.zs-axis-lead{margin:0 0 10px;font-size:13.5px;color:#55615A}
.zs-mapband,.zs-mapband:visited{display:flex;align-items:center;gap:12px;background:#143F2E;color:#fff;border-radius:14px;padding:16px;text-decoration:none;margin:6px 0 10px}
.zs-mapband .t{font-size:16.5px;font-weight:800;display:block}
.zs-mapband .s{font-size:12.5px;opacity:.85;display:block;margin-top:2px}
.zs-mapband .chev{margin-left:auto;font-size:22px}
.zs-linkrow,.zs-linkrow:visited{display:flex;align-items:center;gap:12px;min-height:56px;padding:10px 2px;border-bottom:1px solid #E3E7E1;color:#17211B;text-decoration:none}
.zs-linkrow .tx{display:grid;gap:1px}
.zs-linkrow .t{font-size:15.5px;font-weight:700}
.zs-linkrow .s{font-size:12.5px;color:#55615A}
.zs-linkrow .chev{margin-left:auto;color:#55615A;font-size:20px}
.zs-note{margin:8px 0 0;font-size:12.5px;color:#55615A;line-height:1.7}

.zs2-sug,.zs2-sug:visited{display:flex;align-items:center;gap:14px;min-height:56px;padding:8px 4px;border-bottom:1px solid #dde2dc;color:#17211B;text-decoration:none;background:none;border-left:0;border-right:0;border-top:0;width:100%;font:inherit;text-align:left;cursor:pointer}
.zs2-sug svg{width:22px;height:22px;color:#143F2E}
.zs2-sug .zs2-ico{flex:none;display:grid;place-items:center;width:28px}
.zs2-sug .zs-body strong{font-size:1rem}
.zs2-sug .zs-body small{margin-top:0}
.zs2-box{display:grid;gap:0}
.zs2-recent-head{display:flex;align-items:center;justify-content:space-between;gap:12px}
.zs2-recent-head h2{margin:8px 0 0}
.zs2-clear{min-height:44px;padding:0 4px;border:0;background:none;color:#55615A;font:inherit;font-size:.9375rem;cursor:pointer;white-space:nowrap}
.zs2-note{margin:0;padding:10px 14px;border-radius:14px;background:#F7F7F3;color:#55615A;font-size:.9375rem}
.zs2-first{display:grid;gap:8px;justify-items:center;margin-top:8px;padding:16px;border-radius:16px;background:#F7F7F3;text-align:center}
.zs2-first p{margin:0;color:#55615A}
.zs2-first a,.zs2-first a:visited{display:inline-flex;align-items:center;justify-content:center;min-height:44px;padding:0 20px;border-radius:999px;background:#143F2E;color:#fff;font-weight:700;text-decoration:none;white-space:nowrap}
[hidden]{display:none!important}
`;

const likeEscape = (token: string): string => token.replace(/[\\%_]/g, (ch) => `\\${ch}`);

function ymOf(iso: string | null | undefined): YearMonth | null {
  if (!iso) return null;
  const time = Date.parse(iso);
  if (Number.isFinite(time)) {
    const d = new Date(time + 9 * 3600 * 1000);
    return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1 };
  }
  const m = iso.match(/^(\d{4})-(\d{2})/);
  return m ? { year: Number(m[1]), month: Number(m[2]) } : null;
}

export function parseSearchV2Query(rawQuery: string, nowMs = Date.now()): SearchV2Parsed {
  const normalized = rawQuery.normalize("NFKC").trim().slice(0, 120);
  const year = jstYearFromMs(nowMs);
  const out: SearchV2Parsed = { raw: normalized, textTokens: [], seasonLabels: [], temporal: [] };
  for (const token of normalized.split(/\s+/u).filter(Boolean)) {
    const spec = parseLibraryV2SearchToken(token, year);
    if (spec.temporalMatch) {
      out.temporal.push(spec.temporalMatch);
      out.seasonLabels.push(token);
    } else {
      out.textTokens.push(token);
    }
  }
  return out;
}

const matchesTemporal = (parsed: SearchV2Parsed, iso: string | null | undefined): boolean => {
  if (parsed.temporal.length === 0) return true;
  const ym = ymOf(iso);
  return parsed.temporal.every((fn) => fn(ym));
};

function textClause(columns: string[], tokens: string[]): { sql: string; binds: string[] } {
  if (tokens.length === 0) return { sql: "1 = 1", binds: [] };
  const binds: string[] = [];
  const parts = tokens.map((token) => {
    const like = `%${likeEscape(token)}%`;
    for (const _ of columns) binds.push(like);
    return `(${columns.map((c) => `${c} LIKE ? ESCAPE '\\'`).join(" OR ")})`;
  });
  return { sql: parts.join(" AND "), binds };
}

function highlightTokens(text: string, tokens: string[]): string {
  const needles = [...new Set(tokens.filter(Boolean))].sort((a, b) => b.length - a.length);
  if (needles.length === 0) return escapeHtml(text);
  const lower = text.toLowerCase();
  const lowered = needles.map((n) => n.toLowerCase());
  let out = "";
  let i = 0;
  while (i < text.length) {
    const hit = lowered.find((n) => lower.startsWith(n, i));
    if (hit) {
      out += `<mark>${escapeHtml(text.slice(i, i + hit.length))}</mark>`;
      i += hit.length;
    } else {
      let next = i + 1;
      while (next < text.length && !lowered.some((n) => lower.startsWith(n, next))) next += 1;
      out += escapeHtml(text.slice(i, next));
      i = next;
    }
  }
  return out;
}

export type SearchV2SpeciesResult = { name: string; group: string; recordCount: number; assetId: string | null; photoUrl?: string | null };
export type SearchV2RecordResult = { observationId: string; label: string; title: string; observedAt: string; areaLabel: string | null; assetId: string | null };

export type SearchV2Results = {
  parsed: SearchV2Parsed;
  species: SearchV2SpeciesResult[];
  places: PlaceSearchInfo[];
  events: Array<{ sessionId: string; title: string; startedAt: string }>;
  records: SearchV2RecordResult[];
};

type PlaceRaw = Parameters<typeof mapPlaceSearchRow>[0];

const normalizeText = (value: string): string => value.normalize("NFKC").trim();
const matchesAllTokens = (label: string, tokens: readonly string[]): boolean => {
  const haystack = normalizeText(label).toLowerCase();
  return tokens.every((token) => haystack.includes(token.toLowerCase()));
};

async function safeAllRows<T>(run: () => Promise<{ results?: T[] }>): Promise<T[]> {
  try { return (await run()).results ?? []; } catch { return []; }
}

async function queryTaxonCountsMatching(db: Db, tokens: readonly string[]): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  const c = textClause(["r.taxon_label"], [...tokens]);
  try {
    const rows = (await db
      .prepare(
        `SELECT TRIM(r.taxon_label) AS label, COUNT(*) AS n
           FROM readmodel_public_observations r
           JOIN observations o ON o.observation_id = r.observation_id
          WHERE ${publicReadmodelGateSql("o")}
            AND COALESCE(o.emergency_hidden, 0) = 0
            AND r.taxon_label IS NOT NULL AND TRIM(r.taxon_label) <> ''
            AND ${c.sql}
          GROUP BY TRIM(r.taxon_label)`,
      )
      .bind(...c.binds)
      .all<{ label?: string | null; n?: number | null }>()).results ?? [];
    for (const row of rows) {
      const label = normalizeText(String(row.label ?? ""));
      if (!label || isWeakTaxonLabel(label) || isTestTaxonLabel(label)) continue;
      out.set(label, Number(row.n ?? 0));
    }
    return out;
  } catch {
    const rows = await safeAllRows(() => db
      .prepare(
        `SELECT TRIM(taxon_label) AS label, COUNT(*) AS n
           FROM readmodel_public_observations
          WHERE taxon_label IS NOT NULL AND TRIM(taxon_label) <> ''
          GROUP BY TRIM(taxon_label)`,
      )
      .bind()
      .all<{ label?: string | null; n?: number | null }>());
    for (const row of rows) {
      const label = normalizeText(String(row.label ?? ""));
      if (!label || isWeakTaxonLabel(label) || isTestTaxonLabel(label) || !matchesAllTokens(label, tokens)) continue;
      out.set(label, Number(row.n ?? 0));
    }
    return out;
  }
}

async function queryCatalogMatching(db: Db, tokens: readonly string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const rows = await safeAllRows(() => db
    .prepare("SELECT canonical_name AS label, taxon_group AS grp FROM species_reader_layers WHERE canonical_name IS NOT NULL AND TRIM(canonical_name) <> ''")
    .bind()
    .all<{ label?: string | null; grp?: string | null }>());
  for (const row of rows) {
    const label = normalizeText(String(row.label ?? ""));
    if (!label || isWeakTaxonLabel(label) || isTestTaxonLabel(label) || !matchesAllTokens(label, tokens)) continue;
    const grp = String(row.grp ?? "").trim().toLowerCase();
    if (grp && grp !== "generic") out.set(label, grp);
    else out.set(label, "");
  }
  return out;
}

async function querySpeciesPhotoAssets(db: Db, names: readonly string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (let i = 0; i < names.length; i += 80) {
    const chunk = names.slice(i, i + 80);
    if (chunk.length === 0) continue;
    const placeholders = chunk.map(() => "?").join(", ");
    try {
      const rows = (await db
        .prepare(
          `SELECT TRIM(r.taxon_label) AS label, ${RECORD_THUMB_SQL} AS asset_id, o.observed_at AS observed_at
             FROM observations o
             JOIN readmodel_public_observations r ON r.observation_id = o.observation_id
            WHERE ${publicReadmodelGateSql("o")}
              AND COALESCE(o.emergency_hidden, 0) = 0
              AND TRIM(r.taxon_label) IN (${placeholders})
            ORDER BY o.observed_at DESC`,
        )
        .bind(...chunk)
        .all<{ label?: string | null; asset_id?: string | null }>()).results ?? [];
      for (const row of rows) {
        const label = normalizeText(String(row.label ?? ""));
        if (!label || !row.asset_id || out.has(label)) continue;
        out.set(label, row.asset_id);
      }
    } catch {
      const rows = await safeAllRows(() => db
        .prepare(
          `SELECT TRIM(o.taxon_label) AS label, ${RECORD_THUMB_SQL} AS asset_id
             FROM observations o
            WHERE o.visibility = 'public' AND TRIM(o.taxon_label) IN (${placeholders})
            ORDER BY o.observed_at DESC`,
        )
        .bind(...chunk)
        .all<{ label?: string | null; asset_id?: string | null }>());
      for (const row of rows) {
        const label = normalizeText(String(row.label ?? ""));
        if (!label || !row.asset_id || out.has(label)) continue;
        out.set(label, row.asset_id);
      }
    }
  }
  return out;
}

async function loadRecordTitles(db: Db, ids: readonly string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const setIf = (id: unknown, value: unknown) => {
    const key = String(id ?? "");
    const text = String(value ?? "").replace(/[\r\n]+/g, " ").trim();
    if (key && text && !out.has(key)) out.set(key, text);
  };
  for (let i = 0; i < ids.length; i += 45) {
    const chunk = ids.slice(i, i + 45);
    if (chunk.length === 0) continue;
    const ph = chunk.map(() => "?").join(", ");
    const indexed = await safeAllRows(() => db
      .prepare(`SELECT observation_id, custom_title, signboard_title FROM record_title_index WHERE observation_id IN (${ph})`)
      .bind(...chunk)
      .all<{ observation_id?: string | null; custom_title?: string | null; signboard_title?: string | null }>());
    for (const row of indexed) {
      setIf(row.observation_id, row.custom_title);
      setIf(row.observation_id, row.signboard_title);
    }
    const notes = await safeAllRows(() => db
      .prepare(`SELECT observation_id, note FROM observations WHERE observation_id IN (${ph})`)
      .bind(...chunk)
      .all<{ observation_id?: string | null; note?: string | null }>());
    for (const row of notes) setIf(row.observation_id, row.note);
  }
  return out;
}

async function queryPlacesMatching(db: Db, tokens: readonly string[]): Promise<PlaceSearchInfo[]> {
  const c = textClause(["p.canonical_name"], [...tokens]);
  const where = `WHERE p.public_profile_status = 'published' AND p.superseded_by_place_id IS NULL AND ${c.sql} ORDER BY p.canonical_name ASC LIMIT 30`;
  try {
    return (await db.prepare(`${PLACE_SEARCH_SELECT_WITH_SUMMARY} ${where}`).bind(...c.binds).all<PlaceRaw>()).results.map(mapPlaceSearchRow);
  } catch {
    try {
      return (await db.prepare(`${PLACE_SEARCH_SELECT} ${where}`).bind(...c.binds).all<PlaceRaw>()).results.map(mapPlaceSearchRow);
    } catch {
      return (await safeAllRows(() => db
        .prepare(`SELECT p.place_id AS place_id, p.canonical_name AS name FROM places p ${where}`)
        .bind(...c.binds)
        .all<PlaceRaw>())).map(mapPlaceSearchRow);
    }
  }
}

export async function querySearchV2Results(rawQuery: string, type: SearchV2Type, db: Db, nowMs = Date.now()): Promise<SearchV2Results> {
  const parsed = parseSearchV2Query(rawQuery, nowMs);
  const hasText = parsed.textTokens.length > 0;
  const hasTemporal = parsed.temporal.length > 0;
  const empty: SearchV2Results = { parsed, species: [], places: [], events: [], records: [] };
  if (!hasText && !hasTemporal) return empty;
  const fetchLimit = hasTemporal ? 400 : 30;
  const recordFetchLimit = hasTemporal ? 400 : 200;
  const withheld = await loadWithheldTaxonKeys(db);
  const exactName = hasText ? (parsed.textTokens.length === 1 ? parsed.textTokens[0]! : parsed.textTokens.join(" ")) : "";

  const [countRow, catalog, events] = await Promise.all([
    (type === "all" || type === "records" || type === "places" || type === "species") && hasText
      ? queryTaxonCountsMatching(db, parsed.textTokens)
      : Promise.resolve(new Map<string, number>()),
    (type === "all" || type === "records" || type === "places" || type === "species") && hasText
      ? queryCatalogMatching(db, parsed.textTokens)
      : Promise.resolve(new Map<string, string>()),
    type === "all" || type === "events"
      ? (async () => {
          const c = textClause(["title"], parsed.textTokens);
          const rows = await db
            .prepare(`SELECT session_id, title, started_at FROM observation_event_sessions WHERE ${c.sql} ORDER BY started_at DESC LIMIT ${fetchLimit}`)
            .bind(...c.binds)
            .all<{ session_id: string; title: string; started_at: string }>()
            .then((r) => r.results)
            .catch(() => []);
          return rows.filter((r) => matchesTemporal(parsed, r.started_at)).slice(0, 30).map((r) => ({ sessionId: r.session_id, title: r.title, startedAt: r.started_at }));
        })()
      : Promise.resolve([] as SearchV2Results["events"]),
  ]);

  let species: SearchV2SpeciesResult[] = [];
  if (hasText && !hasTemporal && (type === "all" || type === "records" || type === "places" || type === "species")) {
    const names = new Set<string>([...countRow.keys(), ...catalog.keys()]);
    for (const name of [...names]) if (isWithheldTaxonLabel(name, withheld)) names.delete(name);
    const list = [...names];
    if (list.length > 0) {
      const [groupMap, assetMap] = await Promise.all([
        resolveTaxonGroups(db, list).catch(() => new Map<string, string>()),
        querySpeciesPhotoAssets(db, list),
      ]);
      const collator = new Intl.Collator("ja");
      const loweredExact = exactName.toLowerCase();
      species = list
        .map((name) => {
          const group = catalog.get(name) || groupMap.get(name) || "other";
          const mapped = ["plant", "bird", "insect", "amphibian_reptile", "mammal", "fungi", "other"].includes(group) ? group : "other";
          const assetId = assetMap.get(name) ?? null;
          return { name, group: mapped, recordCount: countRow.get(name) ?? 0, assetId, photoUrl: thumbUrlOf(assetId) };
        })
        .sort((a, b) => {
          const aExact = a.name.toLowerCase() === loweredExact ? 0 : 1;
          const bExact = b.name.toLowerCase() === loweredExact ? 0 : 1;
          return aExact - bExact || collator.compare(a.name, b.name);
        });
    }
  }

  let records: SearchV2RecordResult[] = [];
  if (type === "all" || type === "records") {
    type Raw = { observation_id: string; taxon_label: string | null; observed_at: string; public_area_label?: string | null; asset_id?: string | null };
    let rows: Raw[] = [];
    if (!hasText) {
      rows = await safeAllRows(() => db
        .prepare(
          `SELECT o.observation_id AS observation_id, o.taxon_label AS taxon_label, o.observed_at AS observed_at, r.public_area_label AS public_area_label, ${RECORD_THUMB_SQL} AS asset_id
             FROM observations o
             JOIN readmodel_public_observations r ON r.observation_id = o.observation_id
            WHERE ${publicReadmodelGateSql("o")} AND COALESCE(o.emergency_hidden, 0) = 0
            ORDER BY o.observed_at DESC LIMIT ${recordFetchLimit}`,
        )
        .bind()
        .all<Raw>());
    } else {
      try {
        rows = (await db
          .prepare(
            `SELECT o.observation_id AS observation_id, o.taxon_label AS taxon_label, o.observed_at AS observed_at, r.public_area_label AS public_area_label, ${RECORD_THUMB_SQL} AS asset_id
               FROM observations o
               JOIN readmodel_public_observations r ON r.observation_id = o.observation_id
              WHERE ${publicReadmodelGateSql("o")} AND COALESCE(o.emergency_hidden, 0) = 0
                AND TRIM(o.taxon_label) = ?
              ORDER BY o.observed_at DESC LIMIT ${recordFetchLimit}`,
          )
          .bind(exactName)
          .all<Raw>()).results ?? [];
      } catch {
        rows = await safeAllRows(() => db
          .prepare(
            `SELECT observation_id, taxon_label, observed_at
               FROM observations
              WHERE ${publicReadmodelGateSql("")} AND TRIM(taxon_label) = ?
              ORDER BY observed_at DESC LIMIT ${recordFetchLimit}`,
          )
          .bind(exactName)
          .all<Raw>());
      }
    }
    const matched = rows
      .filter((r) => matchesTemporal(parsed, r.observed_at))
      .filter((r) => !isWeakTaxonLabel(r.taxon_label) && !isTestTaxonLabel(String(r.taxon_label ?? "")))
      .filter((r) => !isWithheldTaxonLabel(r.taxon_label, withheld))
      .slice(0, 150);
    const titles = await loadRecordTitles(db, matched.map((r) => r.observation_id));
    records = matched.map((r) => {
      const label = !isWeakTaxonLabel(r.taxon_label) && !isTestTaxonLabel(String(r.taxon_label ?? "")) ? normalizeText(String(r.taxon_label)) : "";
      const title = titles.get(r.observation_id) ?? label;
      return {
        observationId: r.observation_id,
        label,
        title,
        observedAt: r.observed_at,
        areaLabel: r.public_area_label ?? null,
        assetId: r.asset_id ?? null,
      };
    });
  }

  const places = hasText && !hasTemporal && species.length === 0 && records.length === 0 && (type === "all" || type === "places")
    ? await queryPlacesMatching(db, parsed.textTokens)
    : [];
  if (type === "places") species = [];
  return { parsed, species, places, events, records };
}

export const placeRowMeta = (locality: string | null | undefined, count: number | null | undefined, isEn: boolean): string =>
  [locality ?? "", count && count > 0 ? (isEn ? `${count} records` : `記録 ${count}件`) : ""].filter(Boolean).join(" ・ ");

const prefixOf = (lang: SearchV2Lang): string => (lang === "ja" ? "/ja" : `/${lang}`);

export async function loadSearchV2Suggestions(rawQuery: string, db: Db, lang: SearchV2Lang): Promise<{ suggestions: SearchV2Suggestion[]; seasonLabels: string[] }> {
  const isEn = lang === "en";
  const prefix = prefixOf(lang);
  const parsed = parseSearchV2Query(rawQuery);
  const text = parsed.textTokens.join(" ");
  if (!text) return { suggestions: [], seasonLabels: parsed.seasonLabels };
  const c = textClause(["taxon_label"], parsed.textTokens);
  const cp = textClause(["p.canonical_name"], parsed.textTokens);
  const ce = textClause(["title"], parsed.textTokens);
  const [species, places, events] = await Promise.all([
    db
      .prepare(`SELECT TRIM(taxon_label) AS label FROM observations WHERE ${publicReadmodelGateSql("")} AND taxon_label IS NOT NULL AND TRIM(taxon_label) <> '' AND ${c.sql} GROUP BY TRIM(taxon_label) ORDER BY MAX(created_at) DESC LIMIT 12`)
      .bind(...c.binds)
      .all<{ label: string }>()
      .then((r) => r.results.filter((s) => !isWeakTaxonLabel(s.label)))
      .catch(() => [] as Array<{ label: string }>),
    (async () => {
      const where = `WHERE p.public_profile_status = 'published' AND p.superseded_by_place_id IS NULL AND ${cp.sql} ORDER BY p.canonical_name ASC LIMIT 4`;
      try {
        return (await db.prepare(`${PLACE_SEARCH_SELECT} ${where}`).bind(...cp.binds).all<PlaceRaw>()).results.map(mapPlaceSearchRow);
      } catch {
        return (await db.prepare(`SELECT p.place_id AS place_id, p.canonical_name AS name FROM places p ${where}`).bind(...cp.binds).all<PlaceRaw>().then((r) => r.results.map(mapPlaceSearchRow)).catch(() => [] as PlaceSearchInfo[]));
      }
    })(),
    db
      .prepare(`SELECT session_id, title, started_at FROM observation_event_sessions WHERE ${ce.sql} ORDER BY started_at DESC LIMIT 3`)
      .bind(...ce.binds)
      .all<{ session_id: string; title: string; started_at: string }>()
      .then((r) => r.results)
      .catch(() => [] as Array<{ session_id: string; title: string; started_at: string }>),
  ]);
  const suggestions: SearchV2Suggestion[] = [
    ...places.map((p) => ({
      kind: "place" as const,
      label: p.name,
      href: `${prefix}/places/${encodeURIComponent(p.placeId)}`,
      meta: [isEn ? "Place" : "場所", p.recordCount && p.recordCount > 0 ? (isEn ? `${p.recordCount} records` : `記録 ${p.recordCount}件`) : ""].filter(Boolean).join(" ・ "),
    })),
    ...species
      .filter((s) => !isTestTaxonLabel(s.label))
      .slice(0, 5)
      .map((s) => ({ kind: "species" as const, label: s.label, href: `${prefix}/search/results?q=${encodeURIComponent(s.label)}`, meta: isEn ? "Species" : "生きもの" })),
    ...events.map((e) => ({
      kind: "event" as const,
      label: e.title,
      href: `${prefix}/events/${encodeURIComponent(e.session_id)}/preview`,
      meta: [isEn ? "Event" : "イベント", formatShortDate(e.started_at, isEn)].filter(Boolean).join(" ・ "),
    })),
  ];
  return { suggestions, seasonLabels: parsed.seasonLabels };
}

export async function handleSearchSuggestV2Api(url: URL, db: Db, env?: Env): Promise<Response> {
  const langParam = url.searchParams.get("lang");
  const lang: SearchV2Lang = langParam === "en" ? "en" : "ja";
  const q = url.searchParams.get("q") ?? "";
  const data = await loadSearchV2Suggestions(q, db, lang);
  if (env && q.trim()) {
    const people = await listSearchPeople(env, q.trim());
    const prefix = prefixOf(lang);
    data.suggestions = [
      ...data.suggestions,
      ...people.map((p) => ({ kind: "person" as const, label: p.displayName, href: `${prefix}/u/${encodeURIComponent(p.userId)}`, meta: lang === "en" ? "Public page" : "公開ページ" })),
    ];
  }
  return json({ ok: true, ...data }, 200, { "cache-control": "no-store" });
}

function suggestionRowHtml(s: SearchV2Suggestion, tokens: string[]): string {
  const icon = s.kind === "place" ? ICON_PIN : s.kind === "event" ? SEARCH_ICON_CALENDAR : s.kind === "person" ? ICON_PERSON : ICON_LEAF;
  return `<li><a class="zs2-sug" href="${escapeHtml(s.href)}" data-zs2-q="${s.kind === "species" ? escapeHtml(s.label) : ""}"><span class="zs2-ico">${icon}</span><span class="zs-body"><strong>${highlightTokens(s.label, tokens)}</strong><small>${escapeHtml(s.meta)}</small></span></a></li>`;
}

function searchAllRowHtml(prefix: string, q: string, isEn: boolean): string {
  return `<li><a class="zs2-sug" href="${escapeHtml(`${prefix}/search/results?q=${encodeURIComponent(q)}`)}" data-zs2-q="${escapeHtml(q)}"><span class="zs2-ico">${ICON_SEARCH_SMALL}</span><span class="zs-body"><strong>${isEn ? `Search "${escapeHtml(q)}"` : `「${escapeHtml(q)}」で探す`}</strong></span></a></li>`;
}

const SEASON_EXAMPLES_JA = ["春", "夏", "秋", "冬", "去年の秋", "2年前の冬"];

async function loadPopularPlaces(db: Db): Promise<PlaceSearchInfo[]> {
  const where = `WHERE p.public_profile_status = 'published' AND p.superseded_by_place_id IS NULL ORDER BY record_count DESC, p.canonical_name ASC LIMIT 5`;
  try {
    return (await db.prepare(`${PLACE_SEARCH_SELECT} ${where}`).all<PlaceRaw>()).results.map(mapPlaceSearchRow);
  } catch {
    return (await db.prepare(`SELECT p.place_id AS place_id, p.canonical_name AS name FROM places p WHERE p.public_profile_status = 'published' AND p.superseded_by_place_id IS NULL ORDER BY p.canonical_name ASC LIMIT 5`).all<PlaceRaw>().then((r) => r.results.map(mapPlaceSearchRow)).catch(() => [] as PlaceSearchInfo[]));
  }
}

async function loadRecentSpecies(db: Db, userId: string): Promise<string[]> {
  const rows = await db
    .prepare(
      `SELECT TRIM(taxon_label) AS label, MAX(observed_at) AS last_at FROM observations
        WHERE owner_user_id = ? AND taxon_label IS NOT NULL AND TRIM(taxon_label) <> ''
        GROUP BY TRIM(taxon_label) ORDER BY last_at DESC LIMIT 12`,
    )
    .bind(userId)
    .all<{ label: string }>()
    .then((r) => r.results)
    .catch(() => [] as Array<{ label: string }>);
  return rows.map((r) => r.label).filter((l) => !isWeakTaxonLabel(l) && !isTestTaxonLabel(l)).slice(0, 6);
}

const LIVE_SCRIPT = (prefix: string, isEn: boolean, lang: string): string => `<script>(function(){
var input=document.getElementById('zs-input'),live=document.getElementById('zs2-live'),idle=document.getElementById('zs2-idle');
if(!input||!live||!idle)return;
var P=${JSON.stringify(prefix)},EN=${isEn ? "true" : "false"},LANG=${JSON.stringify(lang)},KEY='zukan-recent-searches',timer=0,seq=0;
var ICONS={place:${JSON.stringify(ICON_PIN)},event:${JSON.stringify(SEARCH_ICON_CALENDAR)},species:${JSON.stringify(ICON_LEAF)},person:${JSON.stringify(ICON_PERSON)},all:${JSON.stringify(ICON_SEARCH_SMALL)}};
function load(){try{var v=JSON.parse(localStorage.getItem(KEY)||'[]');return Array.isArray(v)?v.filter(function(x){return typeof x==='string'&&x;}).slice(0,6):[];}catch(e){return[];}}
function save(q){q=(q||'').trim();if(!q)return;try{var l=load().filter(function(x){return x!==q;});l.unshift(q);localStorage.setItem(KEY,JSON.stringify(l.slice(0,6)));}catch(e){}}
function el(tag,cls,text){var e=document.createElement(tag);if(cls)e.className=cls;if(text!=null)e.textContent=text;return e;}
function row(kind,href,title,meta,q){var li=el('li'),a=el('a','zs2-sug');a.href=href;if(q)a.setAttribute('data-zs2-q',q);var ic=el('span','zs2-ico');ic.innerHTML=ICONS[kind];var b=el('span','zs-body');b.appendChild(el('strong',null,title));if(meta)b.appendChild(el('small',null,meta));a.appendChild(ic);a.appendChild(b);li.appendChild(a);return li;}
function show(items,q){live.textContent='';var ul=el('ul','zs-list');items.forEach(function(s){ul.appendChild(row(s.kind,s.href,s.label,s.meta,s.kind==='species'?s.label:''));});ul.appendChild(row('all',P+'/search/results?q='+encodeURIComponent(q),EN?'Search "'+q+'"':'\\u300c'+q+'\\u300d\\u3067\\u63a2\\u3059','',q));live.appendChild(ul);}
function update(){var q=input.value.trim();if(!q){live.hidden=true;idle.hidden=false;return;}idle.hidden=true;live.hidden=false;var my=++seq;fetch('/api/v1/search/suggest-v2?q='+encodeURIComponent(q)+'&lang='+LANG,{headers:{accept:'application/json'}}).then(function(r){return r.json();}).then(function(d){if(my!==seq)return;show((d&&d.suggestions)||[],q);}).catch(function(){if(my!==seq)return;show([],q);});}
input.addEventListener('input',function(){clearTimeout(timer);timer=setTimeout(update,140);});
if(input.form)input.form.addEventListener('submit',function(){save(input.value);});
document.addEventListener('click',function(e){var a=e.target&&e.target.closest?e.target.closest('[data-zs2-q]'):null;if(a)save(a.getAttribute('data-zs2-q'));});
var wrap=document.getElementById('zs2-recent'),list=document.getElementById('zs2-recent-list'),clr=document.getElementById('zs2-recent-clear');
if(wrap&&list){var items=load();if(items.length){items.forEach(function(q){var a=el('a','zs-chip',q);a.href=P+'/search/results?q='+encodeURIComponent(q);list.appendChild(a);});wrap.hidden=false;}
if(clr)clr.addEventListener('click',function(){try{localStorage.removeItem(KEY);}catch(e){}wrap.hidden=true;});}
if(window.matchMedia&&matchMedia('(max-width:480px)').matches){input.placeholder=EN?'Search by word':'言葉で探す';}
var fs=document.querySelector('[data-focus-search]');if(fs)fs.addEventListener('click',function(e){e.preventDefault();input.focus();input.scrollIntoView({block:'center'});});
})();</script>`;

export async function handleSearchExploreV2Route(
  url: URL,
  lang: SearchV2Lang,
  session: SessionLike,
  db: Db,
  regionsHref: string | null = null,
  env?: Env,
): Promise<Response> {
  const q = (url.searchParams.get("q") ?? "").trim().slice(0, 120);
  const isEn = lang === "en";
  const prefix = prefixOf(lang);
  const authenticated = Boolean(session && !session.banned);
  const parsed = parseSearchV2Query(q);

  const [suggest, popular, recentSpecies, people] = await Promise.all([
    q ? loadSearchV2Suggestions(q, db, lang) : Promise.resolve({ suggestions: [] as SearchV2Suggestion[], seasonLabels: [] as string[] }),
    q ? Promise.resolve([] as PlaceSearchInfo[]) : loadPopularPlaces(db).then((r) => r.filter((p) => (p.recordCount ?? 0) > 0)),
    q || !authenticated || !session ? Promise.resolve([] as string[]) : loadRecentSpecies(db, session.userId),
    env ? listSearchPeople(env, q || undefined) : Promise.resolve([] as Array<{ userId: string; displayName: string }>),
  ]);
  const peopleSuggestions: SearchV2Suggestion[] = q
    ? people.map((p) => ({ kind: "person" as const, label: p.displayName, href: `${prefix}/u/${encodeURIComponent(p.userId)}`, meta: isEn ? "Public page" : "公開ページ" }))
    : [];

  const speciesChipHtml = (label: string) =>
    `<a class="zs-chip" data-zs2-q="${escapeHtml(label)}" href="${escapeHtml(`${prefix}/search/results?q=${encodeURIComponent(label)}`)}">${escapeHtml(label)}</a>`;
  const seasonChips = (isEn ? [] : SEASON_EXAMPLES_JA).map((s) => `<a class="zs-chip" data-zs2-q="${escapeHtml(s)}" href="${escapeHtml(`${prefix}/search/seasons?q=${encodeURIComponent(s)}`)}">${escapeHtml(s)}</a>`).join("");

  const liveInner = q
    ? `<ul class="zs-list">${[...suggest.suggestions, ...peopleSuggestions].map((s) => suggestionRowHtml(s, parsed.textTokens)).join("")}${searchAllRowHtml(prefix, q, isEn)}</ul>`
    : "";

  const popularHtml = popular
    .map((p) =>
      renderSearchRow({
        href: `${prefix}/places/${encodeURIComponent(p.placeId)}`,
        title: p.name,
        meta: placeRowMeta(p.locality, p.recordCount, isEn),
        badge: isEn ? "Place" : "場所",
        thumbUrl: thumbUrlOf(p.thumbAssetId),
      }),
    )
    .join("");

  const body = `<style>${ZUKAN_SEARCH_CSS}${ZUKAN_SEARCH_V2_CSS}</style>
  <section class="zs" data-search-v2="explore">
    ${renderSearchHead(isEn ? "Explore" : "探す", `${prefix}/library`, isEn ? "Back" : "戻る")}
    ${renderSearchBar({
      action: `${prefix}/search/results`,
      q,
      placeholder: isEn ? "Search by word (species, places, shops)" : "言葉で探す（種の名前・場所・店の名前など）",
      label: isEn ? "Search" : "検索キーワード",
      micLabel: isEn ? "Voice search" : "音声で探す",
    })}
    <div id="zs2-live" class="zs2-box" data-search-v2-live="1"${q ? "" : " hidden"} aria-live="polite">${liveInner}</div>
    <div id="zs2-idle" style="display:grid;gap:16px"${q ? " hidden" : ""}>
      <div id="zs2-recent" hidden><div class="zs2-recent-head"><h2 class="zs-h2">${isEn ? "Recent searches" : "最近探した言葉"}</h2><button type="button" class="zs2-clear" id="zs2-recent-clear">${isEn ? "Clear" : "消す"}</button></div><div class="zs-chips" id="zs2-recent-list"></div></div>
      ${recentSpecies.length ? `<div data-search-v2="recent-species"><h2 class="zs-h2">${isEn ? "Your recent finds" : "最近記録した生きもの"}</h2><div class="zs-chips">${recentSpecies.map(speciesChipHtml).join("")}</div></div>` : ""}
      <div class="zs-axis" data-search-axis="where">
        <div class="zs-axis-head"><h2>${isEn ? "By place" : "どこ"}</h2><span class="en">WHERE</span></div>
        <a class="zs-mapband" href="${escapeHtml(`${prefix}/map`)}"><span><span class="t">${isEn ? "Search on the map" : "地図で探す"}</span><span class="s">${isEn ? "Records near you and at your destination" : "いまの場所の近く、旅先の記録も"}</span></span><span class="chev" aria-hidden="true">›</span></a>
        ${regionsHref ? `<a class="zs-linkrow" data-search-regions-link="1" href="${escapeHtml(regionsHref)}"><span class="tx"><span class="t">${isEn ? "Regions" : "地域の一覧"}</span><span class="s">${isEn ? "Cities and towns, starting with Shizuoka" : "静岡県の市と町から"}</span></span><span class="chev" aria-hidden="true">›</span></a>` : ""}
        ${popularHtml ? `<div><h2 class="zs-h2">${isEn ? "Places with most records" : "記録の多い場所"}</h2><ul class="zs-list">${popularHtml}</ul></div>` : ""}
      </div>
      <div class="zs-axis" data-search-axis="what">
        <div class="zs-axis-head"><h2>${isEn ? "By thing" : "なに"}</h2><span class="en">WHAT</span></div>
        <a class="zs-linkrow" href="#" data-focus-search="1"><span class="tx"><span class="t">${isEn ? "Search by species name" : "種の名前で探す"}</span><span class="s">${isEn ? "To the species page" : "カタバミ、アカハライモリ… 種のページへ"}</span></span><span class="chev" aria-hidden="true">›</span></a>
        <a class="zs-linkrow" href="${escapeHtml(`${prefix}/learn`)}"><span class="tx"><span class="t">${isEn ? "Search by word meaning" : "言葉の意味から探す"}</span><span class="s">${isEn ? "Terms and learning pages" : "同定ってなに？ 用語と学びのページへ"}</span></span><span class="chev" aria-hidden="true">›</span></a>
        <a class="zs-linkrow" href="${escapeHtml(`${prefix}/learn/invasive-species`)}"><span class="tx"><span class="t">${isEn ? "Learn about invasive species" : "外来種を知る"}</span><span class="s">${isEn ? "What to do, and where they are recorded" : "見つけたときの対応と、分布の記録"}</span></span><span class="chev" aria-hidden="true">›</span></a>
      </div>
      ${seasonChips ? `<div class="zs-axis" data-search-axis="when"><div class="zs-axis-head"><h2>${isEn ? "By season" : "いつ"}</h2><span class="en">WHEN</span></div><div data-search-v2="season-words"><div class="zs-chips">${seasonChips}</div></div></div>` : ""}
      ${people.length && !q ? `<div class="zs-axis" data-search-axis="who"><div class="zs-axis-head"><h2>${isEn ? "By person" : "だれ"}</h2><span class="en">WHO</span></div><p class="zs-axis-lead">${isEn ? "Find people by name." : "記録している人を、名前で探せます。"}</p><ul class="zs-list">${people.map((p) => `<li><a class="zs2-sug" href="${escapeHtml(`${prefix}/u/${encodeURIComponent(p.userId)}`)}"><span class="zs2-ico">${ICON_PERSON}</span><span class="zs-body"><strong>${escapeHtml(p.displayName)}</strong><small>${isEn ? "Public page" : "公開ページ"}</small></span></a></li>`).join("")}</ul><p class="zs-note">${isEn ? "Only people who publish their whole page appear here. You can also search names from the search box above." : "出るのは、ページ全体を公開している人だけです。名前で探す窓は上の検索欄からも使えます。"}</p></div>` : ""}
    </div>
  </section>
  ${LIVE_SCRIPT(prefix, isEn, lang)}`;

  const html = renderZukanCommonShell({
    lang,
    title: isEn ? "Explore" : "探す",
    activeNav: "none",
    authenticated,
    displayName: session?.displayName ?? null,
    avatarUrl: session?.hasAvatar ? "/api/v1/profile/avatar/me" : null,
    bodyHtml: body,
    pathname: `${prefix}/search/explore`,
  });
  return new Response(html, { status: 200, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "private, no-store" } });
}

function normalizeType(raw: string | null): SearchV2Type {
  return raw === "places" || raw === "events" || raw === "records" || raw === "species" ? raw : "all";
}

export async function handleSearchResultsV2Route(
  url: URL,
  lang: SearchV2Lang,
  session: SessionLike,
  db: Db,
): Promise<Response> {
  const rawQ = (url.searchParams.get("q") ?? "").trim().slice(0, 120);
  const type = normalizeType(url.searchParams.get("type"));
  const isEn = lang === "en";
  const prefix = prefixOf(lang);
  const authenticated = Boolean(session && !session.banned);
  const data = await querySearchV2Results(rawQ, type, db);
  const q = data.parsed.raw;
  const encodedQ = encodeURIComponent(q);
  const dotDate = (iso: string): string => {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
    return m ? `${m[1]}.${m[2]}.${m[3]}` : formatShortDate(iso, isEn);
  };

  const speciesRows = data.species
    .map((sp) => {
      const groupLabel = taxaGroupLabel(sp.group, lang);
      const desc = isEn ? `${groupLabel} · ${sp.recordCount} ${sp.recordCount === 1 ? "record" : "records"}` : `${groupLabel}・記録 ${sp.recordCount}件`;
      const photoUrl = sp.photoUrl ?? thumbUrlOf(sp.assetId);
      return `<a class="zk-place-row" data-search-species="${escapeHtml(sp.name)}" href="${escapeHtml(`${prefix}/species/${encodeURIComponent(sp.name)}`)}">${renderExploreThumb(photoUrl)}<span class="zk-row-main"><span class="zk-row-name">${escapeHtml(sp.name)}</span><span class="zk-row-desc">${escapeHtml(desc)}</span></span></a>`;
    })
    .join("");

  const recordRows = data.records
    .map((r) => {
      const fallbackTitle = r.label || (isEn ? "Unnamed record" : "名前なしの記録");
      const title = r.title || fallbackTitle;
      const thumb = renderExploreThumb(thumbUrlOf(r.assetId), { alt: "" });
      return `<a class="zk-record-row" data-search-record="${escapeHtml(r.observationId)}" href="${escapeHtml(`${prefix}/observations/${encodeURIComponent(r.observationId)}`)}">${thumb}<span class="zk-row-main"><span class="zk-row-title">${escapeHtml(title)}</span><span class="zk-row-meta">${escapeHtml(dotDate(r.observedAt))}</span></span></a>`;
    })
    .join("");

  const placeRows = data.places
    .map((p) => {
      const desc = (p.summary && p.summary.trim()) || p.locality || "";
      return `<a class="zk-place-row" data-search-place="${escapeHtml(p.placeId)}" href="${escapeHtml(`${prefix}/places/${encodeURIComponent(p.placeId)}`)}">${renderExploreThumb(thumbUrlOf(p.thumbAssetId))}<span class="zk-row-main"><span class="zk-row-name">${escapeHtml(p.name)}</span>${desc ? `<span class="zk-row-desc">${escapeHtml(desc)}</span>` : ""}</span></a>`;
    })
    .join("");

  const hasAny = Boolean(speciesRows || recordRows || placeRows);
  const speciesSection = speciesRows
    ? `<h2 class="zk-h">${isEn ? "Species" : "種"}</h2><div data-search-v2-group="species">${speciesRows}</div>${type === "species" ? "" : `<a class="zk-link zk-see-all" href="${escapeHtml(`${prefix}/search/results?q=${encodedQ}&type=species`)}">${isEn ? `See all species for "${escapeHtml(q)}"` : `「${escapeHtml(q)}」の種をすべて見る`}</a>`}`
    : "";
  const recordSection = recordRows
    ? `<h2 class="zk-h">${isEn ? "Records" : "記録"}</h2><p class="zk-sub">${isEn ? `Records confirmed with the name "${escapeHtml(q)}"` : `名前が「${escapeHtml(q)}」と確認された記録`}</p><div data-search-v2-group="records">${recordRows}</div><a class="zk-link zk-see-all" href="${escapeHtml(`${prefix}/records?view=public&q=${encodedQ}`)}">${isEn ? `See all records for "${escapeHtml(q)}"` : `「${escapeHtml(q)}」の記録をすべて見る`}</a>`
    : "";
  const placeSection = placeRows
    ? `<h2 class="zk-h">${isEn ? "Places" : "場所"}</h2><div data-search-v2-group="places">${placeRows}</div>`
    : "";

  const taxaExplore = isEn
    ? [["bird", "Birds"], ["plant", "Plants"], ["insect", "Insects"]]
    : [["bird", "鳥類"], ["plant", "植物"], ["insect", "昆虫"]];
  const zeroHtml = !q
    ? `<p class="zk-empty-lead">${isEn ? "Type a word to search." : "探したい言葉を入れてください。"}</p>
      <h2 class="zk-h">${isEn ? "Explore by group" : "分類から探す"}</h2>${taxaExplore.map(([key, label]) => `<a class="zk-link zk-taxa-link" href="${escapeHtml(`${prefix}/taxa/${key}`)}">${escapeHtml(label!)}</a>`).join("")}
      <h2 class="zk-h">${isEn ? "Explore by place" : "場所から探す"}</h2><a class="zk-link zk-taxa-link" href="${escapeHtml(`${prefix}/regions`)}">${isEn ? "Explore the list of places" : "場所の一覧から探す"}</a>`
    : `<div data-search-v2="empty" data-search-empty="1">
      <p class="zk-empty-lead">${isEn ? `No species, places, or records were found for "${escapeHtml(q)}".` : "種・場所・記録のどれも見つかりませんでした。"}</p>
      <p class="zk-empty-note">${isEn ? "A name that is not found does not mean the living thing is absent." : "名前が見つからなくても、その生きものがいないことを示すものではありません。"}</p>
      <p class="zk-empty-note is-muted">${isEn ? "Try different words, or explore by group or place." : "ことばを変えて探すか、分類や場所から辿れます。"}</p>
      <h2 class="zk-h">${isEn ? "Explore by group" : "分類から探す"}</h2>${taxaExplore.map(([key, label]) => `<a class="zk-link zk-taxa-link" href="${escapeHtml(`${prefix}/taxa/${key}`)}">${escapeHtml(label!)}</a>`).join("")}
      <h2 class="zk-h">${isEn ? "Explore by place" : "場所から探す"}</h2><a class="zk-link zk-taxa-link" href="${escapeHtml(`${prefix}/regions`)}">${isEn ? "Explore the list of places" : "場所の一覧から探す"}</a>
    </div>`;

  const seasonNote = data.parsed.seasonLabels.length
    ? `<p class="zk-sub" data-search-v2="season-note">${isEn ? `Filtering by time: ${escapeHtml(data.parsed.seasonLabels.join(" "))}` : `「${escapeHtml(data.parsed.seasonLabels.join(" "))}」の時期で絞り込んでいます`}</p>`
    : "";

  const body = `<div class="zk-page" data-search-v2="results" data-search-type="${type}">
    <form class="sq-bar" method="get" action="${escapeHtml(`${prefix}/search/results`)}" role="search">
      <input class="sq-input" type="search" name="q" value="${escapeHtml(q)}" aria-label="${isEn ? "Search words" : "検索のことば"}" enterkeyhint="search">
      <button class="zk-btn zk-btn-primary sq-btn" type="submit">${isEn ? "Search" : "探す"}</button>
    </form>
    <h1 class="zk-place-title" style="margin-top:14px">${q ? (isEn ? `Search results for "${escapeHtml(q)}"` : `「${escapeHtml(q)}」の検索結果`) : isEn ? "Search" : "検索結果"}</h1>
    ${seasonNote}
    ${hasAny ? `<p class="zk-sub">${isEn ? "Counts are the number of records with a confirmed name." : "件数は、名前が確認できた記録の数です。"}</p>${speciesSection}${recordSection}${placeSection}` : zeroHtml}
    <p class="zk-closing">${isEn ? "That is all for search results" : "検索結果はここまで"}</p>
    ${renderExploreSignupBand(prefix, isEn, authenticated)}
  </div>`;

  const html = shell({
    footer: true,
    activeNav: "none",
    title: isEn ? "Search results" : "検索結果",
    extraCss: EXPLORE_UI_CSS,
    lang,
    authenticated,
    displayName: session?.displayName ?? null,
    avatarUrl: session?.hasAvatar ? "/api/v1/profile/avatar/me" : null,
    pathname: `${prefix}/search/results`,
    body,
    seo: {
      title: isEn ? "Search results | ZUKAN" : "検索結果 | ZUKAN",
      description: isEn ? "Search species, places, and confirmed records on ZUKAN." : "ZUKANで生きものの種・場所・名前が確認された記録を探せます。",
      origin: SEO_DEFAULT_ORIGIN,
      suffix: "/search/results",
      noindex: true,
    },
  });
  return new Response(html, { status: 200, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "private, no-store" } });
}
