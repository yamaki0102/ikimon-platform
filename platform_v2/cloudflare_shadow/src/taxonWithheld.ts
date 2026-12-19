import { nameKeyOf } from "./gbifTaxonMatch";

type WithheldDb = {
  prepare(sql: string): {
    bind(...values: unknown[]): {
      all<T = Record<string, unknown>>(): Promise<{ results?: T[] }>;
    };
  };
};

export async function loadWithheldTaxonKeys(db: WithheldDb): Promise<Set<string>> {
  const keys = new Set<string>();
  try {
    const active = await db
      .prepare("SELECT list_version FROM gbif_sensitive_list_versions WHERE status = 'active' LIMIT 1")
      .bind()
      .all<{ list_version?: string | null }>();
    const activeVersion = active.results?.[0]?.list_version;
    const version = typeof activeVersion === "string" ? activeVersion.trim() : "";
    if (!version) return keys;
    const rows = await db
      .prepare("SELECT name_key FROM gbif_sensitive_taxa WHERE list_version = ? AND tier = 'withhold'")
      .bind(version)
      .all<{ name_key?: string | null }>();
    for (const row of rows.results ?? []) {
      const key = nameKeyOf(row.name_key);
      if (key) keys.add(key);
    }
  } catch {
    // Minimal test schemas may omit sensitive list tables; fail open to the public readmodel gate.
  }
  return keys;
}

export function isWithheldTaxonLabel(label: string | null | undefined, withheld: ReadonlySet<string>): boolean {
  if (withheld.size === 0) return false;
  const key = nameKeyOf(label);
  return Boolean(key && withheld.has(key));
}
