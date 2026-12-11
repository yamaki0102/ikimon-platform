import type { PersonalPageData, PersonalPageSection } from "./personalPageData";

const SECTIONS: PersonalPageSection[] = ["seeking", "talk", "words", "affiliations", "profile", "family", "mail", "phone"];

function clone(d: PersonalPageData): PersonalPageData {
  return structuredClone(d);
}

function setHidden<T extends { hidden?: boolean }>(item: T | undefined, show: boolean): void {
  if (!item) return;
  if (show) delete item.hidden;
  else item.hidden = true;
}

export function applyVisibilityToggle(d: PersonalPageData, key: string, show: boolean): PersonalPageData {
  const next = clone(d);
  if (key.startsWith("section:")) {
    const section = key.slice("section:".length) as PersonalPageSection;
    if (!SECTIONS.includes(section)) return d;
    const set = new Set(next.hiddenSections ?? []);
    if (show) set.delete(section);
    else set.add(section);
    next.hiddenSections = set.size ? [...set] : undefined;
    return next;
  }
  const parts = key.split(":").map((p) => Number(p));
  if (key.startsWith("affiliation:")) setHidden(next.affiliations[parts[1]!], show);
  else if (key.startsWith("profile:")) setHidden(next.profile[parts[1]!], show);
  else if (key.startsWith("family:")) setHidden(next.family[parts[1]!], show);
  else if (key.startsWith("shelf:") && parts.length === 2) setHidden(next.shelves[parts[1]!], show);
  else if (key.startsWith("shelf:") && parts.length === 3) setHidden(next.shelves[parts[1]!]?.items[parts[2]!], show);
  else return d;
  return next;
}

export function applyPublish(d: PersonalPageData, published: boolean): PersonalPageData {
  const next = clone(d);
  next.published = published;
  return next;
}

export function applyDisplayName(
  d: PersonalPageData,
  input: { kind: "real" | "field" | "handle"; handleName?: string; handleReading?: string; fieldName?: string; fieldReading?: string },
): PersonalPageData {
  const next = clone(d);
  const prev = next.displayName;
  const dn: NonNullable<PersonalPageData["displayName"]> =
    prev && typeof prev === "object"
      ? { kind: prev.kind, ...(prev.fieldName ? { fieldName: prev.fieldName } : {}), ...(prev.fieldReading ? { fieldReading: prev.fieldReading } : {}), ...(prev.handleName ? { handleName: prev.handleName } : {}), ...(prev.handleReading ? { handleReading: prev.handleReading } : {}) }
      : { kind: "real" as const };
  dn.kind = input.kind;
  if (input.handleName !== undefined) dn.handleName = input.handleName || undefined;
  if (input.handleReading !== undefined) dn.handleReading = input.handleReading || undefined;
  if (input.fieldName !== undefined) dn.fieldName = input.fieldName || undefined;
  if (input.fieldReading !== undefined) dn.fieldReading = input.fieldReading || undefined;
  next.displayName = dn;
  return next;
}

export function applyShelfProduct(d: PersonalPageData, shelfIndex: number, itemIndex: number, asin: string): PersonalPageData {
  const next = clone(d);
  const item = next.shelves[shelfIndex]?.items[itemIndex] as ({ asin?: string } & PersonalPageData["shelves"][number]["items"][number]) | undefined;
  if (!item) return d;
  if (asin) item.asin = asin;
  else delete item.asin;
  return next;
}
