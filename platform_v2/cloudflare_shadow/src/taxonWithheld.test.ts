import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { isWithheldTaxonLabel, loadWithheldTaxonKeys } from "./taxonWithheld";

function dbOf(sqlite: DatabaseSync) {
  return {
    prepare(query: string) {
      let values: unknown[] = [];
      const stmt = {
        bind(...args: unknown[]) { values = args; return stmt; },
        async all<T>() { return { results: sqlite.prepare(query).all(...(values as never[])) as T[] }; },
      };
      return stmt;
    },
  };
}

test("loadWithheldTaxonKeys reads only withhold rows of the active sensitive list", async (t) => {
  const sqlite = new DatabaseSync(":memory:");
  t.after(() => sqlite.close());
  sqlite.exec(`
    CREATE TABLE gbif_sensitive_list_versions (list_version TEXT PRIMARY KEY, status TEXT NOT NULL);
    CREATE TABLE gbif_sensitive_taxa (list_version TEXT NOT NULL, name_key TEXT NOT NULL, tier TEXT NOT NULL);
    INSERT INTO gbif_sensitive_list_versions VALUES ('old', 'retired'), ('v2', 'active');
    INSERT INTO gbif_sensitive_taxa VALUES
      ('old', 'ミゾゴイ', 'withhold'),
      ('v2', 'ミゾゴイ', 'withhold'),
      ('v2', 'タンチョウ', 'coarse'),
      ('v2', 'Pitta nympha', 'withhold');
  `);
  const keys = await loadWithheldTaxonKeys(dbOf(sqlite));
  assert.equal(keys.size, 2);
  assert.equal(isWithheldTaxonLabel("ミゾゴイ", keys), true);
  assert.equal(isWithheldTaxonLabel(" ミゾゴイ ", keys), true);
  assert.equal(isWithheldTaxonLabel("PITTA  NYMPHA", keys), true);
  assert.equal(isWithheldTaxonLabel("タンチョウ", keys), false);
  assert.equal(isWithheldTaxonLabel("カワセミ", keys), false);
});

test("loadWithheldTaxonKeys returns no keys when the sensitive tables are absent", async (t) => {
  const sqlite = new DatabaseSync(":memory:");
  t.after(() => sqlite.close());
  const keys = await loadWithheldTaxonKeys(dbOf(sqlite));
  assert.equal(keys.size, 0);
  assert.equal(isWithheldTaxonLabel("ミゾゴイ", keys), false);
});
