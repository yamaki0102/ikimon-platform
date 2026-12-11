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
  const prevDn = prev && typeof prev === "object" ? prev : undefined;
  const dn: NonNullable<PersonalPageData["displayName"]> =
    prevDn
      ? { kind: prevDn.kind, ...(prevDn.fieldName ? { fieldName: prevDn.fieldName } : {}), ...(prevDn.fieldReading ? { fieldReading: prevDn.fieldReading } : {}), ...(prevDn.handleName ? { handleName: prevDn.handleName } : {}), ...(prevDn.handleReading ? { handleReading: prevDn.handleReading } : {}) }
      : { kind: "real" as const };
  dn.kind = input.kind;
  if (input.handleName !== undefined) dn.handleName = input.handleName || undefined;
  if (input.handleReading !== undefined) dn.handleReading = input.handleReading || undefined;
  if (input.fieldName !== undefined) dn.fieldName = input.fieldName || undefined;
  if (input.fieldReading !== undefined) dn.fieldReading = input.fieldReading || undefined;
  const restoreName = (nameKey: "handleName" | "fieldName", readingKey: "handleReading" | "fieldReading"): void => {
    if (dn[nameKey]) return;
    if (prevDn?.[nameKey]) {
      dn[nameKey] = prevDn[nameKey];
      dn[readingKey] = prevDn[readingKey];
      return;
    }
    const prevKind = prevDn?.kind;
    const prevKindUsable =
      prevKind === "real" ||
      (prevKind === "handle" && Boolean(prevDn?.handleName)) ||
      (prevKind === "field" && Boolean(prevDn?.fieldName));
    dn.kind = prevKindUsable ? prevKind! : "real";
  };
  if (dn.kind === "handle") restoreName("handleName", "handleReading");
  else if (dn.kind === "field") restoreName("fieldName", "fieldReading");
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
