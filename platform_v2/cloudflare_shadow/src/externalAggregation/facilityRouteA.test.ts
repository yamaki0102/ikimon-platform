import assert from "node:assert/strict";
import test from "node:test";
import { migratedDb } from "./sqliteDb.testkit";

test("route A migration attributes hospital-only sources and leaves J2-07 unattributed", () => {
  const { sqlite } = migratedDb();

  const expected: Array<[string, string]> = [
    ["J2-05", "浜松医療センター"],
    ["J10-04", "静岡市立静岡病院"],
    ["J10-05", "磐田市立総合病院"],
  ];

  for (const [sourceId, facilityName] of expected) {
    const row = sqlite
      .prepare(
        "SELECT s.source_id, s.facility_id, f.name AS facility_name FROM ext_sources s LEFT JOIN ext_facilities f ON f.facility_id = s.facility_id WHERE s.source_id = ?",
      )
      .get(sourceId) as { source_id: string; facility_id: string | null; facility_name: string | null } | undefined;
    assert.ok(row, `missing source ${sourceId}`);
    assert.ok(row.facility_id !== null && row.facility_id.length > 0, `expected non-null facility_id for ${sourceId}`);
    assert.equal(row.facility_name, facilityName);
  }

  const j207 = sqlite
    .prepare("SELECT source_id, facility_id FROM ext_sources WHERE source_id = ?")
    .get("J2-07") as { source_id: string; facility_id: string | null } | undefined;
  assert.ok(j207);
  assert.equal(j207.facility_id, null);
});
