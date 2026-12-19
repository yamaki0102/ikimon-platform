import type { Env } from "./core/env";
import { json } from "./core/http";
import { handleSearchResultsV2Route, querySearchV2Results, type SearchV2Type } from "./zukanSearchV2";

export type SearchResultType = "all" | "places" | "events" | "records" | "species";

type SessionLike = {
  userId: string;
  displayName?: string | null;
  banned?: boolean;
  hasAvatar?: boolean;
} | null;

function normalizeType(raw: string | null): SearchResultType {
  if (raw === "places" || raw === "events" || raw === "records" || raw === "species") {
    return raw;
  }
  return "all";
}

export async function handleSearchResultsApi(url: URL, db: Env["OBS_DB"]): Promise<Response> {
  const query = (url.searchParams.get("q") ?? "").trim();
  const type = normalizeType(url.searchParams.get("type"));
  const results = await querySearchV2Results(query, type as SearchV2Type, db);
  return json({
    ok: true,
    query: results.parsed.raw,
    type,
    species: results.species,
    places: results.places,
    events: results.events,
    records: results.records.map((r) => ({
      observationId: r.observationId,
      taxonDisplayName: r.label,
      title: r.title,
      observedAt: r.observedAt,
      areaLabel: r.areaLabel,
      assetId: r.assetId,
    })),
  });
}

export async function handleSearchResultsRoute(
  url: URL,
  lang: "ja" | "en" | "es" | "pt-br",
  session: SessionLike,
  db: Env["OBS_DB"]
): Promise<Response> {
  return handleSearchResultsV2Route(url, lang, session, db);
}
