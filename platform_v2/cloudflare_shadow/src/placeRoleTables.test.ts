import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { ZukanFoundationV2D1Repository } from "../../src/services/zukanFoundationV2D1Repository";

function openCoreBase(): DatabaseSync {
  const sqlite = new DatabaseSync(":memory:");
  for (const filename of [
    "0009_zukan_foundation_v2_source_identity.sql",
    "0010_zukan_foundation_v2_predicate_claims.sql",
    "0011_zukan_foundation_v2_authority_resolution.sql",
    "0012_zukan_foundation_v2_governance_rights.sql",
    "0013_zukan_foundation_v2_disputes_coverage.sql",
    "0014_zukan_foundation_v2_integrity_hardening.sql",
    "0026_place_steward_predicates.sql",
    "0027_zukan_observation_place_publications.sql",
  ]) {
    sqlite.exec(readFileSync(new URL(`../migrations/core/${filename}`, import.meta.url), "utf8"));
  }
  return sqlite;
}

const MIGRATION_0028 = readFileSync(
  new URL("../migrations/core/0028_place_role_tables.sql", import.meta.url),
  "utf8",
);

function d1Wrap(sqlite: DatabaseSync) {
  return {
    prepare(query: string) {
      let args: unknown[] = [];
      const stmt = {
        bind(...values: unknown[]) {
          args = values;
          return stmt;
        },
        async first<T>() {
          return (sqlite.prepare(query).get(...(args as never[])) as T | undefined) ?? null;
        },
        async all<T>() {
          return { results: sqlite.prepare(query).all(...(args as never[])) as T[] };
        },
        async run() {
          return sqlite.prepare(query).run(...(args as never[]));
        },
      };
      return stmt;
    },
    async batch(statements: Array<{ run(): Promise<unknown> }>) {
      const out = [];
      for (const s of statements) out.push(await s.run());
      return out;
    },
  };
}

test("0028 applies to empty and existing DBs idempotently, creates signals/checks tables, and enforces valid_from+observed_at", (t) => {
  const emptyDb = openCoreBase();
  t.after(() => emptyDb.close());
  emptyDb.exec(MIGRATION_0028);
  emptyDb.exec(MIGRATION_0028);

  const defs = emptyDb.prepare(
    `SELECT predicate_uri, predicate_version, value_type, cardinality, polarity_mode, temporal_profile
       FROM zukan_predicate_definitions
      WHERE predicate_uri IN ('zukan:place.steward', 'zukan:place.activity_org', 'zukan:place.contact')
      ORDER BY predicate_uri`,
  ).all() as Array<Record<string, unknown>>;
  assert.deepEqual(defs.map((row) => ({ ...row })), [
    { predicate_uri: "zukan:place.activity_org", predicate_version: 1, value_type: "reference", cardinality: "many", polarity_mode: "positive_or_negative", temporal_profile: "valid_time" },
    { predicate_uri: "zukan:place.contact", predicate_version: 1, value_type: "json", cardinality: "many", polarity_mode: "positive_or_negative", temporal_profile: "valid_time" },
    { predicate_uri: "zukan:place.steward", predicate_version: 1, value_type: "reference", cardinality: "many", polarity_mode: "positive_or_negative", temporal_profile: "valid_time" },
  ]);

  const existingDb = openCoreBase();
  t.after(() => existingDb.close());
  existingDb.exec(`
    INSERT INTO zukan_subject_identities(subject_id, tenant_id, subject_kind)
    VALUES ('place:plc_abc', 'zukan', 'place'),
           ('org:ws_1', 'zukan', 'organization'),
           ('pub_1', 'zukan', 'source_publisher');
    INSERT INTO zukan_predicate_definitions(predicate_uri, predicate_version, value_type, cardinality, polarity_mode, temporal_profile)
    VALUES ('species.native_status', 1, 'string', 'one', 'positive_or_negative', 'valid_time');
    INSERT INTO zukan_claims(claim_id, subject_id, predicate_uri, predicate_version, tenant_id)
    VALUES ('clm_old', 'place:plc_abc', 'species.native_status', 1, 'zukan');
  `);
  existingDb.exec(MIGRATION_0028);

  existingDb.prepare(
    `INSERT INTO zukan_claim_revisions(claim_revision_id, claim_id, revision, predicate_uri, predicate_version, polarity, valid_from, observed_at)
     VALUES ('rev_old_1', 'clm_old', 1, 'species.native_status', 1, 'positive', NULL, NULL)`,
  ).run();

  for (const predicate of ["zukan:place.steward", "zukan:place.activity_org", "zukan:place.contact"]) {
    const claimId = `clm_${predicate}`;
    existingDb.prepare(
      `INSERT INTO zukan_claims(claim_id, subject_id, predicate_uri, predicate_version, tenant_id, workspace_id)
       VALUES (?, 'place:plc_abc', ?, 1, 'zukan', NULL)`,
    ).run(claimId, predicate);

    assert.throws(() => {
      existingDb.prepare(
        `INSERT INTO zukan_claim_revisions(claim_revision_id, claim_id, revision, predicate_uri, predicate_version, polarity, valid_from, observed_at)
         VALUES (?, ?, 1, ?, 1, 'positive', NULL, '2026-11-30T00:00:00Z')`,
      ).run(`rev_novf_${predicate}`, claimId, predicate);
    }, /zukan_place_role_time_required/);

    assert.throws(() => {
      existingDb.prepare(
        `INSERT INTO zukan_claim_revisions(claim_revision_id, claim_id, revision, predicate_uri, predicate_version, polarity, valid_from, observed_at)
         VALUES (?, ?, 1, ?, 1, 'positive', '2026-11-30T00:00:00Z', NULL)`,
      ).run(`rev_noobs_${predicate}`, claimId, predicate);
    }, /zukan_place_role_time_required/);

    existingDb.prepare(
      `INSERT INTO zukan_claim_revisions(claim_revision_id, claim_id, revision, predicate_uri, predicate_version, polarity, visibility, valid_from, observed_at)
       VALUES (?, ?, 1, ?, 1, 'positive', 'public', '2026-11-30T00:00:00Z', '2026-11-30T00:00:00Z')`,
    ).run(`rev_ok_${predicate}`, claimId, predicate);
  }

  existingDb.prepare(
    `INSERT INTO place_role_signals(signal_id, claim_id, user_id, signal_kind, as_of, created_at)
     VALUES ('sig_1', 'clm_zukan:place.steward', 'usr_1', 'propose', '2026-11-30T00:00:00Z', '2026-11-30T00:00:00Z')`,
  ).run();
  assert.throws(() => {
    existingDb.prepare(
      `INSERT INTO place_role_signals(signal_id, claim_id, user_id, signal_kind, as_of, created_at)
       VALUES ('sig_dup', 'clm_zukan:place.steward', 'usr_1', 'propose', '2026-11-30T00:00:00Z', '2026-11-30T00:00:00Z')`,
    ).run();
  });

  existingDb.prepare(
    `INSERT INTO place_role_domain_checks(check_id, claim_id, source_kind, source_url_sha256, source_host, observed_site_domain, org_email_domain, listing_name_match, result, checker, policy_version, checked_at)
     VALUES ('chk_1', 'clm_zukan:place.steward', 'official_site', ?, 'renri.example.jp', 'renri.example.jp', 'renri.example.jp', 1, 'match', 'auto', 'v1', '2026-11-30T00:00:00Z')`,
  ).run("a".repeat(64));
});

test("ZukanFoundationV2D1Repository does not fail when zukan_subject_identities contains place and organization rows", async (t) => {
  const db = openCoreBase();
  t.after(() => db.close());
  db.exec(MIGRATION_0028);
  db.exec(`
    INSERT INTO zukan_subject_identities(subject_id, tenant_id, subject_kind)
    VALUES ('place:plc_abc', 'zukan', 'place'),
           ('org:ws_1', 'zukan', 'organization'),
           ('pub_1', 'zukan', 'source_publisher');
  `);
  const repo = new ZukanFoundationV2D1Repository(d1Wrap(db) as never);
  const state = await repo.readSourceImportState({
    tenantId: "zukan",
    subjectIds: ["pub_1"],
    sourceWorkIds: [],
    sourceEditionIds: [],
    contentFixityEventIds: [],
    contentObjectIds: [],
    publicIdentifierIds: [],
  });
  assert.equal(state.subjects.length, 1);
  assert.equal(state.subjects[0]!.subjectKind, "source_publisher");
});
