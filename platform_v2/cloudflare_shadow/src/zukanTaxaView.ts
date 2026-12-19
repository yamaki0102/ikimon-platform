import type { Env } from "./core/env";
import { escapeHtml } from "./core/http";
import { publicReadmodelGateSql } from "./publicSafetyGate";
import { SEO_DEFAULT_ORIGIN, shell, tr } from "./invasiveMapV1";
import { inferTaxonGroupForLabel, resolveTaxonGroups } from "./zukanMapTaxonGroup";
import { isWeakTaxonLabel } from "./taxonNameResolver";
import { isTestTaxonLabel } from "./zukanSearchPromptAndSuggest";
import { isWithheldTaxonLabel, loadWithheldTaxonKeys } from "./taxonWithheld";
import { EXPLORE_UI_CSS, MEDIA_WITHHELD_LABEL_JA, RECORD_THUMB_SQL, renderExploreSignupBand, renderExploreThumb, thumbUrlOf } from "./zukanSearchUi";

export type TaxaDb = Env["OBS_DB"];
type Lang = "ja" | "en" | "es" | "pt-br";
type SessionLike = { userId: string; displayName?: string | null; banned?: boolean; hasAvatar?: boolean } | null;

export type TaxaSpeciesItem = {
  name: string;
  recordCount: number;
  group: string;
  photoUrl: string | null;
  withheldPhoto: boolean;
};

export type TaxaGroupItem = {
  key: string;
  label: string;
  species: TaxaSpeciesItem[];
};

export const TAXA_PREVIEW_LIMIT = 4;

const TAXA_GROUP_ORDER = ["plant", "bird", "insect", "amphibian_reptile", "mammal", "fungi", "other"] as const;

const TAXA_GROUP_LABELS: Readonly<Record<string, string>> = {
  plant: "植物",
  bird: "鳥類",
  insect: "昆虫",
  amphibian_reptile: "両生類",
  mammal: "哺乳類",
  fungi: "きのこ・菌類",
  other: "その他",
};

const TAXA_GROUP_LABELS_EN: Readonly<Record<string, string>> = {
  plant: "Plants",
  bird: "Birds",
  insect: "Insects",
  amphibian_reptile: "Amphibians and reptiles",
  mammal: "Mammals",
  fungi: "Fungi",
  other: "Other",
};

const GROUP_ALIASES: Readonly<Record<string, string>> = {
  bird: "bird",
  birds: "bird",
  aves: "bird",
  "｜鳥": "bird",
  "鳥": "bird",
  "鳥類": "bird",
  plant: "plant",
  plants: "plant",
  "植物": "plant",
  insect: "insect",
  insects: "insect",
  "昆虫": "insect",
  "虫": "insect",
  amphibian_reptile: "amphibian_reptile",
  amphibian: "amphibian_reptile",
  amphibians: "amphibian_reptile",
  reptile: "amphibian_reptile",
  "両生類": "amphibian_reptile",
  "両生類・は虫類": "amphibian_reptile",
  "両生類・爬虫類": "amphibian_reptile",
  mammal: "mammal",
  mammals: "mammal",
  "哺乳類": "mammal",
  fungi: "fungi",
  fungus: "fungi",
  "きのこ": "fungi",
  "きのこ・菌類": "fungi",
  "菌類": "fungi",
  other: "other",
  others: "other",
  "その他": "other",
};

function normalizeGroupKey(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let decoded = raw;
  try { decoded = decodeURIComponent(raw); } catch { decoded = raw; }
  const key = decoded.normalize("NFKC").trim().toLowerCase();
  if (!key) return null;
  if (GROUP_ALIASES[key]) return GROUP_ALIASES[key]!;
  if (TAXA_GROUP_ORDER.includes(key as (typeof TAXA_GROUP_ORDER)[number])) return key;
  return null;
}

export function taxaGroupLabel(key: string, lang: Lang = "ja"): string {
  return lang === "ja" ? TAXA_GROUP_LABELS[key] ?? "その他" : TAXA_GROUP_LABELS_EN[key] ?? "Other";
}

async function safeAll<T>(run: () => Promise<{ results?: T[] }>): Promise<T[]> {
  try { return (await run()).results ?? []; } catch { return []; }
}

async function queryTaxonCounts(db: TaxaDb): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  const queries = [
    `SELECT TRIM(r.taxon_label) AS label, COUNT(*) AS n
       FROM readmodel_public_observations r
       JOIN observations o ON o.observation_id = r.observation_id
      WHERE ${publicReadmodelGateSql("o")}
        AND COALESCE(o.emergency_hidden, 0) = 0
        AND r.taxon_label IS NOT NULL AND TRIM(r.taxon_label) <> ''
      GROUP BY TRIM(r.taxon_label)`,
    `SELECT TRIM(r.taxon_label) AS label, COUNT(*) AS n
       FROM readmodel_public_observations r
      WHERE r.taxon_label IS NOT NULL AND TRIM(r.taxon_label) <> ''
      GROUP BY TRIM(r.taxon_label)`,
  ];
  for (const sql of queries) {
    try {
      const rows = (await db.prepare(sql).bind().all<{ label?: string | null; n?: number | null }>()).results ?? [];
      for (const row of rows) {
        const label = String(row.label ?? "").normalize("NFKC").trim();
        if (!label || isWeakTaxonLabel(label) || isTestTaxonLabel(label)) continue;
        out.set(label, Number(row.n ?? 0));
      }
      if (out.size > 0 || sql === queries[0]) return out;
    } catch {
      // Try the next, smaller schema.
    }
  }
  return out;
}

async function queryCatalogGroups(db: TaxaDb): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  try {
    const rows = (await db
      .prepare("SELECT canonical_name AS label, taxon_group AS grp FROM species_reader_layers WHERE canonical_name IS NOT NULL AND TRIM(canonical_name) <> ''")
      .bind()
      .all<{ label?: string | null; grp?: string | null }>()).results ?? [];
    for (const row of rows) {
      const label = String(row.label ?? "").normalize("NFKC").trim();
      if (!label || isWeakTaxonLabel(label) || isTestTaxonLabel(label)) continue;
      const grp = String(row.grp ?? "").trim().toLowerCase();
      if (grp && grp !== "generic" && TAXA_GROUP_ORDER.includes(grp as (typeof TAXA_GROUP_ORDER)[number])) out.set(label, grp);
    }
  } catch {
    // Catalog is optional; recorded labels still produce the taxonomy.
  }
  return out;
}

async function queryTaxonPhotoAssets(db: TaxaDb, names: readonly string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (let i = 0; i < names.length; i += 80) {
    const chunk = names.slice(i, i + 80);
    if (chunk.length === 0) continue;
    const placeholders = chunk.map(() => "?").join(", ");
    const sql = `SELECT TRIM(r.taxon_label) AS label, ${RECORD_THUMB_SQL} AS asset_id, o.observed_at AS observed_at
      FROM observations o
      JOIN readmodel_public_observations r ON r.observation_id = o.observation_id
     WHERE ${publicReadmodelGateSql("o")}
       AND COALESCE(o.emergency_hidden, 0) = 0
       AND TRIM(r.taxon_label) IN (${placeholders})
     ORDER BY o.observed_at DESC`;
    try {
      const rows = (await db.prepare(sql).bind(...chunk).all<{ label?: string | null; asset_id?: string | null }>()).results ?? [];
      for (const row of rows) {
        const label = String(row.label ?? "").normalize("NFKC").trim();
        if (!label || !row.asset_id || out.has(label)) continue;
        out.set(label, row.asset_id);
      }
    } catch {
      // Minimal schemas without the readmodel join can still resolve a scrubbed asset.
    }
    if ([...chunk].some((name) => !out.has(name))) {
      const fallback = `SELECT TRIM(o.taxon_label) AS label, ${RECORD_THUMB_SQL} AS asset_id
        FROM observations o
       WHERE o.visibility = 'public' AND TRIM(o.taxon_label) IN (${placeholders})
       ORDER BY o.observed_at DESC`;
      try {
        const rows = (await db.prepare(fallback).bind(...chunk).all<{ label?: string | null; asset_id?: string | null }>()).results ?? [];
        for (const row of rows) {
          const label = String(row.label ?? "").normalize("NFKC").trim();
          if (!label || !row.asset_id || out.has(label)) continue;
          out.set(label, row.asset_id);
        }
      } catch {
        // No photo is available; the row falls back to 写真なし.
      }
    }
  }
  return out;
}

export async function loadTaxaGroups(
  db: TaxaDb,
  photoLoader?: (ids: readonly string[]) => Promise<Map<string, string>>,
  options: { withheldKeys?: ReadonlySet<string> } = {},
): Promise<TaxaGroupItem[]> {
  const [counts, catalog, withheld] = await Promise.all([
    queryTaxonCounts(db),
    queryCatalogGroups(db),
    options.withheldKeys ? Promise.resolve(options.withheldKeys) : loadWithheldTaxonKeys(db),
  ]);
  const allNames = new Set<string>([...counts.keys(), ...catalog.keys()]);
  for (const name of [...allNames]) {
    if (isWithheldTaxonLabel(name, withheld)) allNames.delete(name);
  }
  if (allNames.size === 0) return [];
  const names = [...allNames];
  const resolvedGroups = await resolveTaxonGroups(db, names).catch(() => new Map<string, string>());
  const assetMap = await queryTaxonPhotoAssets(db, names);
  let verifiedUrls = new Map<string, string>();
  if (photoLoader) {
    try {
      const ids = [...assetMap.values()];
      const observationIds = await queryObservationIdsForAssets(db, names);
      const pool = observationIds.length > 0 ? observationIds : ids;
      verifiedUrls = await photoLoader(pool).catch(() => new Map<string, string>());
    } catch {
      verifiedUrls = new Map();
    }
  }
  const photosByLabel = await queryPhotoObservationIds(db, names).catch(() => new Map<string, string>());
  const grouped = new Map<string, TaxaSpeciesItem[]>();
  for (const name of names) {
    const catalogGroup = catalog.get(name);
    const group = catalogGroup ?? resolvedGroups.get(name) ?? inferTaxonGroupForLabel(name);
    const key = TAXA_GROUP_ORDER.includes(group as (typeof TAXA_GROUP_ORDER)[number]) ? group : "other";
    const obsId = photosByLabel.get(name);
    const verified = obsId ? verifiedUrls.get(obsId) : undefined;
    const asset = assetMap.get(name);
    const photoUrl = verified ?? thumbUrlOf(asset);
    const list = grouped.get(key) ?? [];
    list.push({ name, recordCount: counts.get(name) ?? 0, group: key, photoUrl, withheldPhoto: false });
    grouped.set(key, list);
  }
  const collator = new Intl.Collator("ja");
  return [...grouped.entries()]
    .map(([key, species]) => ({
      key,
      label: taxaGroupLabel(key, "ja"),
      species: species.sort((a, b) => collator.compare(a.name, b.name)),
    }))
    .sort((a, b) => TAXA_GROUP_ORDER.indexOf(a.key as never) - TAXA_GROUP_ORDER.indexOf(b.key as never));
}

async function queryPhotoObservationIds(db: TaxaDb, names: readonly string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (let i = 0; i < names.length; i += 80) {
    const chunk = names.slice(i, i + 80);
    const placeholders = chunk.map(() => "?").join(", ");
    try {
      const rows = (await db
        .prepare(`SELECT TRIM(r.taxon_label) AS label, o.observation_id AS observation_id, ${RECORD_THUMB_SQL} AS asset_id, o.observed_at AS observed_at
          FROM observations o
          JOIN readmodel_public_observations r ON r.observation_id = o.observation_id
         WHERE ${publicReadmodelGateSql("o")} AND COALESCE(o.emergency_hidden, 0) = 0
           AND TRIM(r.taxon_label) IN (${placeholders})
         ORDER BY o.observed_at DESC`)
        .bind(...chunk)
        .all<{ label?: string | null; observation_id?: string | null; asset_id?: string | null }>()).results ?? [];
      for (const row of rows) {
        const label = String(row.label ?? "").normalize("NFKC").trim();
        if (!label || !row.observation_id || !row.asset_id || out.has(label)) continue;
        out.set(label, row.observation_id);
      }
    } catch {
      // handled by asset fallback
    }
  }
  return out;
}

async function queryObservationIdsForAssets(db: TaxaDb, names: readonly string[]): Promise<string[]> {
  const out = new Set<string>();
  try {
    for (let i = 0; i < names.length; i += 80) {
      const chunk = names.slice(i, i + 80);
      const placeholders = chunk.map(() => "?").join(", ");
      const rows = (await db
        .prepare(`SELECT o.observation_id AS observation_id FROM observations o
          JOIN readmodel_public_observations r ON r.observation_id = o.observation_id
         WHERE ${publicReadmodelGateSql("o")} AND COALESCE(o.emergency_hidden, 0) = 0
           AND TRIM(r.taxon_label) IN (${placeholders}) AND ${RECORD_THUMB_SQL} IS NOT NULL
         ORDER BY o.observed_at DESC LIMIT 800`)
        .bind(...chunk)
        .all<{ observation_id?: string | null }>()).results ?? [];
      for (const row of rows) if (row.observation_id) out.add(row.observation_id);
    }
  } catch {
    // fall through to no verified lookup
  }
  return [...out];
}

export function renderTaxaGroupPage(options: {
  group: TaxaGroupItem;
  lang: Lang;
  authenticated: boolean;
  displayName?: string | null;
  avatarUrl?: string | null;
  pathname: string;
  showAll?: boolean;
  cspNonce?: string | null;
}): string {
  const L = options.lang;
  const isEn = L !== "ja";
  const prefix = L === "ja" ? "/ja" : `/${L}`;
  const groupKey = options.group.key;
  const groupLabel = taxaGroupLabel(groupKey, L);
  const titleText = isEn ? `${groupLabel} species` : `${groupLabel}の種`;
  const showAll = Boolean(options.showAll) || options.group.species.length <= TAXA_PREVIEW_LIMIT;
  const visible = showAll ? options.group.species : options.group.species.slice(0, TAXA_PREVIEW_LIMIT);
  const rows = visible.map((sp) => {
    const media = renderExploreThumb(sp.photoUrl, { protectedLabel: sp.withheldPhoto });
    const desc = isEn
      ? `${sp.recordCount} ${sp.recordCount === 1 ? "record" : "records"}`
      : `記録 ${sp.recordCount}件`;
    return `<a class="zk-place-row" data-taxa-species="${escapeHtml(sp.name)}" href="${escapeHtml(`${prefix}/species/${encodeURIComponent(sp.name)}`)}">${media}<span class="zk-row-main"><span class="zk-row-name">${escapeHtml(sp.name)}</span><span class="zk-row-desc">${escapeHtml(desc)}</span></span></a>`;
  }).join("");
  const hasZero = options.group.species.some((sp) => sp.recordCount === 0);
  const zeroNote = hasZero
    ? `<p class="zk-zero-note" data-taxa-zero-note="1">${isEn ? "Species with 0 records are species with no confirmed record yet. This does not mean they are absent." : "記録 0件の種は、まだ確認できた記録が無い種です。いないことを示すものではありません。"}</p>`
    : "";
  const seeAll = !showAll && options.group.species.length > TAXA_PREVIEW_LIMIT
    ? `<a class="zk-link zk-see-all" data-taxa-see-all="1" href="${escapeHtml(`${prefix}/taxa/${encodeURIComponent(groupKey)}?all=1`)}">${isEn ? `See all ${groupLabel} species` : `${groupLabel}の種をすべて見る`}</a>`
    : "";
  const closingText = isEn ? `That is all for ${groupLabel} species` : `${groupLabel}の種はここまで`;
  const body = `<div class="zk-page" data-taxa-view="group" data-taxa-group="${escapeHtml(groupKey)}">
    <nav class="zk-breadcrumb" aria-label="${isEn ? "Breadcrumb" : "パンくず"}"><a href="${escapeHtml(`${prefix}/taxa`)}">${isEn ? "Species" : "生きものの種"}</a><span class="zk-crumb-sep" aria-hidden="true">＞</span><span>${escapeHtml(groupLabel)}</span></nav>
    <h1 class="zk-place-title">${escapeHtml(groupLabel)}</h1>
    <p class="zk-sub">${isEn ? "Counts are the number of records with a confirmed name. Species are listed in Japanese kana order, not by number of records." : "件数は、名前が確認できた記録の数です。並びは名前の五十音順で、記録の多い順ではありません。"}</p>
    <h2 class="zk-h">${escapeHtml(titleText)}</h2>
    <div data-taxa-species-list="1">${rows}</div>
    ${seeAll}
    ${zeroNote}
    <p class="zk-closing">${escapeHtml(closingText)}</p>
    ${renderExploreSignupBand(prefix, isEn, options.authenticated)}
  </div>`;
  return shell({
    footer: true,
    activeNav: "none",
    seo: {
      title: isEn ? `${groupLabel} species | ZUKAN` : `${groupLabel}の種 | ZUKAN`,
      description: isEn ? `Species in ${groupLabel} on ZUKAN, with confirmed record counts.` : `${groupLabel}の種を、名前が確認できた記録の件数とともに表示します。`,
      origin: SEO_DEFAULT_ORIGIN,
      suffix: `/taxa/${encodeURIComponent(groupKey)}`,
      image: null,
    },
    title: isEn ? `${groupLabel} species` : `${groupLabel}の種`,
    extraCss: EXPLORE_UI_CSS,
    lang: L,
    authenticated: options.authenticated,
    displayName: options.displayName,
    avatarUrl: options.avatarUrl,
    pathname: options.pathname,
    body,
    cspNonce: options.cspNonce,
  });
}

export function renderTaxaIndexPage(options: {
  groups: readonly TaxaGroupItem[];
  lang: Lang;
  authenticated: boolean;
  displayName?: string | null;
  avatarUrl?: string | null;
  pathname: string;
  cspNonce?: string | null;
}): string {
  const L = options.lang;
  const isEn = L !== "ja";
  const prefix = L === "ja" ? "/ja" : `/${L}`;
  const rows = options.groups.map((g) => {
    const label = taxaGroupLabel(g.key, L);
    const count = isEn ? `${g.species.length} ${g.species.length === 1 ? "species" : "species"}` : `${g.species.length}種`;
    return `<a class="zk-place-row" data-taxa-group-link="${escapeHtml(g.key)}" href="${escapeHtml(`${prefix}/taxa/${encodeURIComponent(g.key)}`)}"><span class="zk-row-main"><span class="zk-row-name">${escapeHtml(label)}</span><span class="zk-row-desc">${escapeHtml(count)}</span></span></a>`;
  }).join("");
  const empty = `<p class="zk-closing" data-taxa-empty="1">${isEn ? "No species have been gathered yet." : "まだ種の一覧は集まっていません。"}</p>`;
  const body = `<div class="zk-page" data-taxa-view="index">
    <nav class="zk-breadcrumb" aria-label="${isEn ? "Breadcrumb" : "パンくず"}"><span>${isEn ? "Species" : "生きものの種"}</span></nav>
    <h1 class="zk-place-title">${isEn ? "Species" : "生きものの種"}</h1>
    <p class="zk-sub">${isEn ? "Choose a group to see its species and confirmed record counts." : "分類を選ぶと、その分類の種と、名前が確認できた記録の件数を見られます。"}</p>
    <h2 class="zk-h">${isEn ? "Groups" : "分類"}</h2>
    <div data-taxa-group-list="1">${rows || empty}</div>
    <p class="zk-closing">${isEn ? "That is all for groups" : "分類はここまで"}</p>
    ${renderExploreSignupBand(prefix, isEn, options.authenticated)}
  </div>`;
  return shell({
    footer: true,
    activeNav: "none",
    seo: {
      title: isEn ? "Species | ZUKAN" : "生きものの種 | ZUKAN",
      description: isEn ? "Browse species groups on ZUKAN with confirmed record counts." : "ZUKANの生きものの種を分類から探せます。件数は名前が確認できた記録の数です。",
      origin: SEO_DEFAULT_ORIGIN,
      suffix: "/taxa",
      image: null,
    },
    title: isEn ? "Species" : "生きものの種",
    extraCss: EXPLORE_UI_CSS,
    lang: L,
    authenticated: options.authenticated,
    displayName: options.displayName,
    avatarUrl: options.avatarUrl,
    pathname: options.pathname,
    body,
    cspNonce: options.cspNonce,
  });
}

export async function handleTaxaRoute(
  url: URL,
  lang: Lang,
  session: SessionLike,
  db: TaxaDb,
  photoLoader?: (ids: readonly string[]) => Promise<Map<string, string>>,
): Promise<Response> {
  const path = url.pathname.replace(/^\/+(?:ja|en|es|pt-br)(?=\/|$)/u, "") || "/";
  const match = path.match(/^\/taxa(?:\/([^/]+))?\/?$/u);
  if (!match) return new Response(JSON.stringify({ error: "not_found" }), { status: 404, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
  const pathGroup = match[1] ?? null;
  const queryGroup = url.searchParams.get("group");
  const requested = pathGroup ?? queryGroup;
  const authenticated = Boolean(session && !session.banned);
  const prefix = lang === "ja" ? "/ja" : `/${lang}`;
  const groups = await loadTaxaGroups(db, photoLoader);
  if (requested) {
    const key = normalizeGroupKey(requested);
    if (!key) return new Response(JSON.stringify({ error: "not_found" }), { status: 404, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
    const found = groups.find((g) => g.key === key);
    if (!found) {
      const label = taxaGroupLabel(key, lang);
      const emptyGroup: TaxaGroupItem = { key, label, species: [] };
      const html = renderTaxaGroupPage({
        group: emptyGroup,
        lang,
        authenticated,
        displayName: session?.displayName ?? null,
        avatarUrl: session?.hasAvatar ? "/api/v1/profile/avatar/me" : null,
        pathname: `${prefix}/taxa/${encodeURIComponent(key)}`,
        showAll: url.searchParams.get("all") === "1",
      });
      return new Response(html, { status: 200, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "private, no-store" } });
    }
    const html = renderTaxaGroupPage({
      group: found,
      lang,
      authenticated,
      displayName: session?.displayName ?? null,
      avatarUrl: session?.hasAvatar ? "/api/v1/profile/avatar/me" : null,
      pathname: `${prefix}/taxa/${encodeURIComponent(key)}`,
      showAll: url.searchParams.get("all") === "1",
    });
    return new Response(html, { status: 200, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "private, no-store" } });
  }
  const html = renderTaxaIndexPage({
    groups,
    lang,
    authenticated,
    displayName: session?.displayName ?? null,
    avatarUrl: session?.hasAvatar ? "/api/v1/profile/avatar/me" : null,
    pathname: `${prefix}/taxa`,
  });
  return new Response(html, { status: 200, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "private, no-store" } });
}

export { MEDIA_WITHHELD_LABEL_JA, renderExploreThumb };
