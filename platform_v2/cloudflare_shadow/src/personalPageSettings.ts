import { renderPersonalNotPublicPage } from "./personalPage";
import type { PersonalPageData } from "./personalPageData";
import { applyDisplayName, applyPublish, applyShelfProduct, applyVisibilityToggle } from "./personalPageSettingsMutations";
import {
  renderPersonalSettingsAddress,
  renderPersonalSettingsItems,
  renderPersonalSettingsName,
  renderPersonalSettingsShelfItem,
  renderPersonalSettingsTop,
  type PersonalRedirectView,
  type ShelfProductCandidate,
} from "./personalPageSettingsView";

export type PersonalPageStoreRow = { document: PersonalPageData; version: number; ownerUserId: string };

export type PersonalPageStore = {
  readBySlug(slug: string): Promise<PersonalPageStoreRow | null>;
  write(slug: string, document: PersonalPageData, version: number): Promise<{ version: number } | "conflict">;
  rename(slug: string, newSlug: string): Promise<{ slug: string } | "taken">;
  listRedirects(slug: string): Promise<PersonalRedirectView[]>;
  stopRedirect(slug: string, fromSlug: string, userId: string): Promise<boolean>;
};

export type PersonalPageSettingsDeps = {
  readSession: () => Promise<{ userId: string } | null>;
  store: PersonalPageStore;
  fieldNameFor?: (userId: string) => Promise<{ fieldName?: string; fieldReading?: string } | null>;
  candidatesFor?: (document: PersonalPageData, shelfIndex: number, itemIndex: number) => Promise<ShelfProductCandidate[]>;
};

export type SettingsResult = { status: number; html?: string; location?: string };

const SLUG_RE = /^[a-z0-9][a-z0-9-]*$/;

export async function handlePersonalSettingsRequest(
  pathname: string,
  request: Request,
  deps: PersonalPageSettingsDeps,
): Promise<SettingsResult | null> {
  const m = pathname.match(/^\/people\/([a-z0-9][a-z0-9-]*)\/settings(?:\/(publish|items|name|address|shelf))?\/?$/);
  if (!m) return null;
  const slug = m[1]!;
  const sub = m[2] ?? "";
  const session = await deps.readSession();
  const row = session ? await deps.store.readBySlug(slug) : null;
  if (!session || !row || row.ownerUserId !== session.userId) {
    return { status: 404, html: renderPersonalNotPublicPage() };
  }
  const doc = row.document;
  const base = `/people/${slug}/settings`;
  const url = new URL(request.url);
  const saved = url.searchParams.get("saved") === "1";

  if (request.method === "GET") {
    if (sub === "") return { status: 200, html: renderPersonalSettingsTop(doc, { saved }) };
    if (sub === "items") return { status: 200, html: renderPersonalSettingsItems(doc, { saved }) };
    if (sub === "name") return { status: 200, html: renderPersonalSettingsName(doc, { saved }) };
    if (sub === "address") {
      const redirects = await deps.store.listRedirects(slug);
      return { status: 200, html: renderPersonalSettingsAddress(doc, redirects, { saved }) };
    }
    if (sub === "shelf") {
      const si = Number(url.searchParams.get("s") ?? "");
      const ii = Number(url.searchParams.get("i") ?? "");
      const item = doc.shelves[si]?.items[ii];
      if (!item) return { status: 404, html: renderPersonalNotPublicPage() };
      const provided = deps.candidatesFor ? await deps.candidatesFor(doc, si, ii) : [];
      const candidates = provided.length
        ? provided
        : item.asin
          ? [{ asin: item.asin, title: item.title, formatLabel: "いま選ばれている商品" }]
          : [];
      return { status: 200, html: renderPersonalSettingsShelfItem(doc, si, ii, candidates, { saved }) };
    }
    return { status: 404, html: renderPersonalNotPublicPage() };
  }

  if (request.method !== "POST") return { status: 405 };
  const form = await request.formData();
  const field = (name: string) => {
    const v = form.get(name);
    return typeof v === "string" ? v : "";
  };

  const save = async (next: PersonalPageData, location: string): Promise<SettingsResult> => {
    const written = await deps.store.write(slug, next, row.version);
    if (written === "conflict") return { status: 303, location };
    return { status: 303, location: `${location}?saved=1` };
  };

  if (sub === "publish") {
    return save(applyPublish(doc, field("published") === "1"), base);
  }
  if (sub === "items") {
    const key = field("key");
    if (key.startsWith("shelf-product:")) {
      const [, si, ii] = key.split(":");
      const custom = field("asinCustom").trim().toUpperCase();
      const asin = custom || field("asin");
      return save(applyShelfProduct(doc, Number(si), Number(ii), asin), `${base}/items`);
    }
    return save(applyVisibilityToggle(doc, key, field("show") === "1"), `${base}/items`);
  }
  if (sub === "name") {
    const kind = field("kind");
    if (kind !== "real" && kind !== "field" && kind !== "handle") return { status: 400 };
    const fieldProfile = kind === "field" && deps.fieldNameFor ? await deps.fieldNameFor(session.userId) : null;
    if (kind === "field" && !(fieldProfile?.fieldName ?? doc.displayName?.fieldName)) {
      return { status: 200, html: renderPersonalSettingsName(doc, { notice: "フィールドネームがまだ登録されていません。ZUKANのプロフィールで名前を付けると、ここで選べます。" }) };
    }
    if (kind === "handle" && !(field("handleName") || doc.displayName?.handleName)) {
      return { status: 200, html: renderPersonalSettingsName(doc, { notice: "ハンドルネームを入力してください。" }) };
    }
    return save(
      applyDisplayName(doc, {
        kind,
        handleName: field("handleName") || undefined,
        handleReading: field("handleReading") || undefined,
        fieldName: fieldProfile?.fieldName,
        fieldReading: fieldProfile?.fieldReading,
      }),
      `${base}/name`,
    );
  }
  if (sub === "address") {
    const stop = field("stopRedirect");
    if (stop) {
      const stopped = await deps.store.stopRedirect(slug, stop, session.userId);
      if (!stopped) return { status: 403 };
      return { status: 303, location: `${base}/address?saved=1` };
    }
    const newSlug = field("newSlug").trim().toLowerCase();
    if (!SLUG_RE.test(newSlug) || newSlug === slug) {
      const redirects = await deps.store.listRedirects(slug);
      return { status: 200, html: renderPersonalSettingsAddress(doc, redirects, { notice: "そのアドレスは使えません。別の文字列にしてください。" }) };
    }
    const renamed = await deps.store.rename(slug, newSlug);
    if (renamed === "taken") {
      const redirects = await deps.store.listRedirects(slug);
      const ownRedirect = redirects.some((r) => r.slug === newSlug);
      return { status: 200, html: renderPersonalSettingsAddress(doc, redirects, { notice: ownRedirect ? "そのアドレスは、いま転送に使われています。先に下の「転送をやめる」を押すと、使えるようになります。" : "そのアドレスは、すでに使われています。" }) };
    }
    return { status: 303, location: `/people/${renamed.slug}/settings?saved=1` };
  }
  return { status: 404, html: renderPersonalNotPublicPage() };
}
