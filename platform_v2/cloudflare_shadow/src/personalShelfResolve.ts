import type { Env } from "./core/env";
import type { PersonalPageData, PersonalShelfItem } from "./personalPageData";

const TOKEN_URL = "https://api.amazon.co.jp/auth/o2/token";
const CATALOG_URL = "https://creatorsapi.amazon/catalog/v1/getItems";
const MARKETPLACE = "www.amazon.co.jp";
const PARTNER_TAG = "zukan.earth-22";
const TOKEN_SCOPE = "creatorsapi::default";
const TOKEN_EXPIRY_MARGIN_MS = 60_000;
const SUCCESS_TTL_MS = 6 * 60 * 60 * 1000;
const FAILURE_TTL_MS = 5 * 60 * 1000;
const MAX_ITEM_IDS = 10;
const RESOURCES = ["images.primary.large", "images.primary.medium", "images.primary.small"];

type ResolvedShelfItem = { coverUrl?: string; href?: string };
type ItemCacheEntry = { value: ResolvedShelfItem | undefined; expiresAt: number };
type TokenCacheEntry = { key: string; value: string; expiresAt: number };

type AmazonImage = { url?: string };
type AmazonItem = {
  asin?: string;
  detailPageURL?: string;
  images?: { primary?: { large?: AmazonImage; medium?: AmazonImage; small?: AmazonImage } };
};
type CatalogResponse = { itemsResult?: { items?: AmazonItem[] } };
type TokenResponse = { access_token?: string; expires_in?: number };

let tokenCache: TokenCacheEntry | null = null;
const itemCache = new Map<string, ItemCacheEntry>();

function lookupId(item: PersonalShelfItem): string | null {
  if (item.asin) return item.asin;
  if (item.isbn) return isbn13ToIsbn10(item.isbn);
  return null;
}

function pickCoverUrl(item: AmazonItem): string | undefined {
  const primary = item.images?.primary;
  return primary?.large?.url ?? primary?.medium?.url ?? primary?.small?.url;
}

function chunk<T>(values: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < values.length; i += size) chunks.push(values.slice(i, i + size));
  return chunks;
}

async function getAccessToken(env: Env, fetchImpl: typeof fetch): Promise<string | null> {
  const clientId = env.AMAZON_CREATORS_CLIENT_ID as string;
  const clientSecret = env.AMAZON_CREATORS_CLIENT_SECRET as string;
  const key = `${clientId}:${clientSecret}`;
  const now = Date.now();
  if (tokenCache && tokenCache.key === key && tokenCache.expiresAt > now) return tokenCache.value;
  const response = await fetchImpl(TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ grant_type: "client_credentials", client_id: clientId, client_secret: clientSecret, scope: TOKEN_SCOPE }),
  });
  if (!response.ok) return null;
  const data = (await response.json()) as TokenResponse;
  if (!data.access_token) return null;
  const ttl = typeof data.expires_in === "number" ? data.expires_in * 1000 : 3_600_000;
  tokenCache = { key, value: data.access_token, expiresAt: now + ttl - TOKEN_EXPIRY_MARGIN_MS };
  return data.access_token;
}

async function fetchItems(ids: string[], token: string, fetchImpl: typeof fetch): Promise<Map<string, ResolvedShelfItem>> {
  const resolved = new Map<string, ResolvedShelfItem>();
  for (const idsChunk of chunk(ids, MAX_ITEM_IDS)) {
    try {
      const response = await fetchImpl(CATALOG_URL, {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "x-marketplace": MARKETPLACE, "content-type": "application/json" },
        body: JSON.stringify({ itemIds: idsChunk, itemIdType: "ASIN", marketplace: MARKETPLACE, partnerTag: PARTNER_TAG, partnerType: "Associates", resources: RESOURCES }),
      });
      const now = Date.now();
      if (!response.ok) {
        for (const id of idsChunk) itemCache.set(id, { value: undefined, expiresAt: now + FAILURE_TTL_MS });
        continue;
      }
      const data = (await response.json()) as CatalogResponse;
      const found = new Map<string, ResolvedShelfItem>();
      for (const item of data.itemsResult?.items ?? []) {
        if (!item.asin) continue;
        const coverUrl = pickCoverUrl(item);
        const href = typeof item.detailPageURL === "string" ? item.detailPageURL : undefined;
        if (!coverUrl && !href) continue;
        found.set(item.asin, { coverUrl, href });
      }
      for (const id of idsChunk) {
        const value = found.get(id);
        if (value) {
          resolved.set(id, value);
          itemCache.set(id, { value, expiresAt: now + SUCCESS_TTL_MS });
        } else {
          itemCache.set(id, { value: undefined, expiresAt: now + FAILURE_TTL_MS });
        }
      }
    } catch {
      const now = Date.now();
      for (const id of idsChunk) itemCache.set(id, { value: undefined, expiresAt: now + FAILURE_TTL_MS });
    }
  }
  return resolved;
}

export async function resolvePersonalShelves(env: Env, page: PersonalPageData, fetchImpl: typeof fetch = fetch): Promise<PersonalPageData> {
  if (!env.AMAZON_CREATORS_CLIENT_ID || !env.AMAZON_CREATORS_CLIENT_SECRET) return page;
  try {
    const ids: string[] = [];
    const seen = new Set<string>();
    for (const shelf of page.shelves) {
      for (const item of shelf.items) {
        const id = lookupId(item);
        if (id && !seen.has(id)) {
          seen.add(id);
          ids.push(id);
        }
      }
    }
    if (ids.length === 0) return page;
    const now = Date.now();
    const resolved = new Map<string, ResolvedShelfItem>();
    const pending: string[] = [];
    for (const id of ids) {
      const entry = itemCache.get(id);
      if (entry && entry.expiresAt > now) {
        if (entry.value) resolved.set(id, entry.value);
      } else {
        pending.push(id);
      }
    }
    if (pending.length > 0) {
      const token = await getAccessToken(env, fetchImpl);
      if (token) {
        const fetched = await fetchItems(pending, token, fetchImpl);
        for (const [id, value] of fetched) resolved.set(id, value);
      }
    }
    let changed = false;
    const shelves = page.shelves.map((shelf) => ({
      ...shelf,
      items: shelf.items.map((item) => {
        const id = lookupId(item);
        const value = id ? resolved.get(id) : undefined;
        if (!value) return item;
        const next: PersonalShelfItem = { ...item };
        if (value.coverUrl) next.coverUrl = value.coverUrl;
        if (value.href) next.href = value.href;
        if (next.coverUrl === item.coverUrl && next.href === item.href) return item;
        changed = true;
        return next;
      }),
    }));
    return changed ? { ...page, shelves } : page;
  } catch {
    return page;
  }
}

export function isbn13ToIsbn10(isbn: string): string | null {
  const digits = isbn.replace(/-/g, "");
  if (!/^978\d{10}$/.test(digits)) return null;
  const core = digits.slice(3, 12);
  let sum = 0;
  for (let i = 0; i < core.length; i += 1) sum += (10 - i) * Number(core[i]);
  const check = (11 - (sum % 11)) % 11;
  return `${core}${check === 10 ? "X" : String(check)}`;
}
