import assert from "node:assert/strict";
import test from "node:test";
import { migratedDb } from "./sqliteDb.testkit";

test("facility master schema and shizuoka hospitals registry migrations apply cleanly", () => {
  const { sqlite } = migratedDb();

  const totalFacilities = sqlite.prepare("SELECT COUNT(*) AS n FROM ext_facilities").get() as { n: number };
  assert.equal(totalFacilities.n, 167);

  const nonHospital = sqlite.prepare("SELECT COUNT(*) AS n FROM ext_facilities WHERE facility_kind != 'hospital'").get() as { n: number };
  assert.equal(nonHospital.n, 0);

  const redCross = sqlite.prepare("SELECT facility_id, name, operator_org_id FROM ext_facilities WHERE name = ?").get("静岡赤十字病院") as
    | { facility_id: string; name: string; operator_org_id: string | null }
    | undefined;
  assert.ok(redCross);
  assert.ok(redCross.operator_org_id !== null && redCross.operator_org_id.length > 0);

  const jobFacilitiesTable = sqlite.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'ext_job_facilities'").get() as
    | { name: string }
    | undefined;
  assert.equal(jobFacilitiesTable?.name, "ext_job_facilities");
  const jobFacilitiesCount = sqlite.prepare("SELECT COUNT(*) AS n FROM ext_job_facilities").get() as { n: number };
  assert.equal(jobFacilitiesCount.n, 0);

  const sourceColumns = (sqlite.prepare("PRAGMA table_info(ext_sources)").all() as Array<{ name: string }>).map(c => c.name);
  assert.ok(sourceColumns.includes("facility_id"));
  assert.ok(sourceColumns.includes("cadence_class"));

  const orgColumns = (sqlite.prepare("PRAGMA table_info(ext_orgs)").all() as Array<{ name: string }>).map(c => c.name);
  assert.ok(orgColumns.includes("corporate_number"));
});
