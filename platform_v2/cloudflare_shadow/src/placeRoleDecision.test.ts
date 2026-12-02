import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import {
  DISAGREE_SPLIT_THRESHOLD,
  decidePlaceRoleDisplay,
  earliestExpiryIso,
  type PlaceRoleClaimInput,
  type PlaceRoleDisplayState,
} from "./placeRoleDecision";
import {
  readPlaceRoleClaims,
  readPlaceRoleDisplay,
  type PlaceRoleReadD1Database,
  type PlaceRoleReadD1Value,
} from "./placeRoleRead";

const NOW = "2026-11-30T12:00:00Z";

const baseClaim = (overrides: Partial<PlaceRoleClaimInput> = {}): PlaceRoleClaimInput => ({
  claimId: "clm_1",
  role: "steward",
  orgLabel: "連理の木",
  workspaceId: null,
  visibility: "public",
  polarity: "positive",
  validFrom: "2026-11-01T00:00:00Z",
  validTo: "2027-11-01T00:00:00Z",
  authorityValidTo: null,
  authorityRevoked: false,
  hasPriorPublicRevision: false,
  scopeKey: null,
  contactUrl: null,
  orgEmails: [],
  domainChecks: [],
  signals: [],
  disputeStatus: "none",
  ...overrides,
});

function verifiedClaim(overrides: Partial<PlaceRoleClaimInput> = {}): PlaceRoleClaimInput {
  return baseClaim({
    role: "contact",
    contactUrl: "https://renri.example.jp/contact",
    authorityValidTo: "2027-11-02T00:00:00Z",
    orgEmails: [
      {
        domain: "renri.example.jp",
        isFreeMail: false,
        verifiedAt: "2026-11-01T00:00:00Z",
        verificationExpiresAt: "2027-06-01T00:00:00Z",
      },
    ],
    domainChecks: [
      {
        sourceKind: "official_site",
        result: "match",
        orgEmailDomain: "renri.example.jp",
        observedSiteDomain: "renri.example.jp",
        listingNameMatch: true,
        checkedAt: "2026-11-02T00:00:00Z",
      },
    ],
    ...overrides,
  });
}

function openCoreTestDb(includeAuthTables = true): DatabaseSync {
  const sqlite = new DatabaseSync(":memory:");
  const files = [
    ...(includeAuthTables ? ["0003_auth_user_accounts.sql"] : []),
    "0009_zukan_foundation_v2_source_identity.sql",
    "0010_zukan_foundation_v2_predicate_claims.sql",
    "0011_zukan_foundation_v2_authority_resolution.sql",
    "0012_zukan_foundation_v2_governance_rights.sql",
    "0013_zukan_foundation_v2_disputes_coverage.sql",
    "0014_zukan_foundation_v2_integrity_hardening.sql",
    "0028_place_role_tables.sql",
  ];
  for (const filename of files) {
    sqlite.exec(readFileSync(new URL(`../migrations/core/${filename}`, import.meta.url), "utf8"));
  }
  return sqlite;
}

function readOnlyD1Wrap(sqlite: DatabaseSync): PlaceRoleReadD1Database {
  return {
    prepare(query: string) {
      if (!/^\s*SELECT\b/i.test(query)) {
        throw new Error(`read-only violation: ${query}`);
      }
      let args: PlaceRoleReadD1Value[] = [];
      const stmt = {
        bind(...values: PlaceRoleReadD1Value[]) {
          args = values;
          return stmt;
        },
        async all<T>() {
          return { results: sqlite.prepare(query).all(...(args as never[])) as T[] };
        },
      };
      return stmt;
    },
  };
}

test("earliestExpiryIso returns the earliest non-null valid ISO date", () => {
  assert.equal(earliestExpiryIso(["2027-12-01T00:00:00Z", null, "2026-12-15T00:00:00Z"]), "2026-12-15T00:00:00Z");
  assert.equal(
    earliestExpiryIso(["2027-11-01T00:00:00Z", "2027-04-01T00:00:00Z", "2027-08-01T00:00:00Z"]),
    "2027-04-01T00:00:00Z",
  );
  assert.equal(earliestExpiryIso([null, undefined]), null);
});

test("table of all 7 display states (none, offered, verified, multiple, split, expired, withdrawn)", () => {
  const cases: Array<{
    name: string;
    claims: PlaceRoleClaimInput[];
    expectedState: PlaceRoleDisplayState;
    expectedRetainedCount: number;
    expectedPrimaryCount: number;
    expectedOtherCount: number;
    expectedSplitNotice: boolean;
    expectedShowContact: boolean;
  }> = [
    {
      name: "なし (none): no claims",
      claims: [],
      expectedState: "none",
      expectedRetainedCount: 0,
      expectedPrimaryCount: 0,
      expectedOtherCount: 0,
      expectedSplitNotice: false,
      expectedShowContact: false,
    },
    {
      name: "なし (none): unpublished non-public or non-null workspaceId claims ignored",
      claims: [baseClaim({ workspaceId: "ws_1" }), baseClaim({ claimId: "clm_priv", visibility: "internal" })],
      expectedState: "none",
      expectedRetainedCount: 0,
      expectedPrimaryCount: 0,
      expectedOtherCount: 0,
      expectedSplitNotice: false,
      expectedShowContact: false,
    },
    {
      name: "申し出 (offered): unverified or free-mail claim without match",
      claims: [
        baseClaim({
          role: "contact",
          contactUrl: "https://example.jp/contact",
          orgEmails: [
            {
              domain: "gmail.com",
              isFreeMail: true,
              verifiedAt: "2026-11-01T00:00:00Z",
              verificationExpiresAt: "2027-11-01T00:00:00Z",
            },
          ],
          domainChecks: [
            {
              sourceKind: "official_site",
              result: "free_mail",
              orgEmailDomain: "gmail.com",
              observedSiteDomain: "example.jp",
              listingNameMatch: true,
              checkedAt: "2026-11-02T00:00:00Z",
            },
          ],
        }),
      ],
      expectedState: "offered",
      expectedRetainedCount: 1,
      expectedPrimaryCount: 1,
      expectedOtherCount: 0,
      expectedSplitNotice: false,
      expectedShowContact: false,
    },
    {
      name: "確認済み (verified): domain match + valid non-free email + valid 3-way deadline",
      claims: [verifiedClaim()],
      expectedState: "verified",
      expectedRetainedCount: 1,
      expectedPrimaryCount: 1,
      expectedOtherCount: 0,
      expectedSplitNotice: false,
      expectedShowContact: true,
    },
    {
      name: "複数 (multiple): 1 verified primary with 2 unverified folded into otherEntries",
      claims: [
        verifiedClaim({ claimId: "clm_v", role: "steward", orgLabel: "主管理団体" }),
        baseClaim({ claimId: "clm_o1", role: "steward", orgLabel: "見立てA" }),
        baseClaim({ claimId: "clm_o2", role: "steward", orgLabel: "見立てB" }),
      ],
      expectedState: "multiple",
      expectedRetainedCount: 3,
      expectedPrimaryCount: 1,
      expectedOtherCount: 2,
      expectedSplitNotice: false,
      expectedShowContact: true,
    },
    {
      name: "複数 (multiple): two active unverified orgs folded into otherEntries",
      claims: [
        baseClaim({ claimId: "clm_a", role: "activity_org", orgLabel: "A保存会" }),
        baseClaim({ claimId: "clm_b", role: "activity_org", orgLabel: "B観察会" }),
      ],
      expectedState: "multiple",
      expectedRetainedCount: 2,
      expectedPrimaryCount: 0,
      expectedOtherCount: 2,
      expectedSplitNotice: false,
      expectedShowContact: false,
    },
    {
      name: "複数 (multiple): different-scope verified entries co-displayed in primaryEntries",
      claims: [
        verifiedClaim({ claimId: "clm_north", role: "steward", orgLabel: "北口管理会", scopeKey: "north" }),
        verifiedClaim({ claimId: "clm_south", role: "steward", orgLabel: "南口管理会", scopeKey: "south" }),
        baseClaim({ claimId: "clm_other", role: "steward", orgLabel: "未確認団体" }),
      ],
      expectedState: "multiple",
      expectedRetainedCount: 3,
      expectedPrimaryCount: 2,
      expectedOtherCount: 1,
      expectedSplitNotice: false,
      expectedShowContact: true,
    },
    {
      name: "割れ (split): verified claim with disagree weight >= 5 opens split automatically and retains contact link",
      claims: [
        verifiedClaim({
          claimId: "clm_verified_auto_split",
          orgLabel: "確認済み団体",
          signals: [
            { userId: "u1", signalKind: "disagree", isNewAccount: false, banned: false, withdrawnAt: null },
            { userId: "u2", signalKind: "disagree", isNewAccount: false, banned: false, withdrawnAt: null },
            { userId: "u3", signalKind: "disagree", isNewAccount: false, banned: false, withdrawnAt: null },
            { userId: "u4", signalKind: "disagree", isNewAccount: false, banned: false, withdrawnAt: null },
            { userId: "u5", signalKind: "disagree", isNewAccount: false, banned: false, withdrawnAt: null },
          ],
          disputeStatus: "none",
        }),
      ],
      expectedState: "split",
      expectedRetainedCount: 1,
      expectedPrimaryCount: 1,
      expectedOtherCount: 0,
      expectedSplitNotice: true,
      expectedShowContact: true,
    },
    {
      name: "割れ (split): open dispute retains verified entry with split notice (まっきー回答3)",
      claims: [
        verifiedClaim({
          claimId: "clm_verified_open_dispute",
          orgLabel: "確認済み団体",
          disputeStatus: "open",
        }),
      ],
      expectedState: "split",
      expectedRetainedCount: 1,
      expectedPrimaryCount: 1,
      expectedOtherCount: 0,
      expectedSplitNotice: true,
      expectedShowContact: true,
    },
    {
      name: "期限切れ (expired): matched email expired earlier than validTo and authorityValidTo",
      claims: [
        verifiedClaim({
          validTo: "2027-11-01T00:00:00Z",
          authorityValidTo: "2027-10-01T00:00:00Z",
          orgEmails: [
            {
              domain: "renri.example.jp",
              isFreeMail: false,
              verifiedAt: "2025-11-01T00:00:00Z",
              verificationExpiresAt: "2026-11-01T00:00:00Z",
            },
          ],
        }),
      ],
      expectedState: "expired",
      expectedRetainedCount: 1,
      expectedPrimaryCount: 1,
      expectedOtherCount: 0,
      expectedSplitNotice: false,
      expectedShowContact: false,
    },
    {
      name: "撤回 (withdrawn): authority revoked + non-public revision hides entry",
      claims: [baseClaim({ visibility: "private", authorityRevoked: true, hasPriorPublicRevision: true })],
      expectedState: "withdrawn",
      expectedRetainedCount: 0,
      expectedPrimaryCount: 0,
      expectedOtherCount: 0,
      expectedSplitNotice: false,
      expectedShowContact: false,
    },
    {
      name: "撤回 (withdrawn): non-public revision superseding public revision hides entry",
      claims: [baseClaim({ visibility: "internal", hasPriorPublicRevision: true })],
      expectedState: "withdrawn",
      expectedRetainedCount: 0,
      expectedPrimaryCount: 0,
      expectedOtherCount: 0,
      expectedSplitNotice: false,
      expectedShowContact: false,
    },
    {
      name: "撤回 (withdrawn): negative polarity withdrawal hides entry",
      claims: [baseClaim({ visibility: "private", polarity: "negative" })],
      expectedState: "withdrawn",
      expectedRetainedCount: 0,
      expectedPrimaryCount: 0,
      expectedOtherCount: 0,
      expectedSplitNotice: false,
      expectedShowContact: false,
    },
  ];

  for (const c of cases) {
    const out = decidePlaceRoleDisplay(c.claims, NOW);
    assert.equal(out.state, c.expectedState, c.name);
    assert.equal(out.entries.length, c.expectedRetainedCount, c.name);
    assert.equal(out.primaryEntries.length, c.expectedPrimaryCount, c.name);
    assert.equal(out.otherEntries.length, c.expectedOtherCount, c.name);
    assert.equal(out.hasSplitNotice, c.expectedSplitNotice, c.name);
    assert.equal(out.entries.some((e) => e.showContactLink), c.expectedShowContact, c.name);
  }
});

test("split threshold is weighted sum >= 5 on verified claims only; offered claims never split on disagree votes", () => {
  assert.equal(DISAGREE_SPLIT_THRESHOLD, 5);

  const belowThreshold = decidePlaceRoleDisplay(
    [
      verifiedClaim({
        signals: [
          { userId: "u1", signalKind: "disagree", isNewAccount: false, banned: false, withdrawnAt: null },
          { userId: "u2", signalKind: "disagree", isNewAccount: false, banned: false, withdrawnAt: null },
          { userId: "u3", signalKind: "disagree", isNewAccount: false, banned: false, withdrawnAt: null },
          { userId: "u4", signalKind: "disagree", isNewAccount: false, banned: false, withdrawnAt: null },
          { userId: "n1", signalKind: "disagree", isNewAccount: true, banned: false, withdrawnAt: null },
          { userId: "n2", signalKind: "disagree", isNewAccount: true, banned: false, withdrawnAt: null },
          { userId: "n3", signalKind: "disagree", isNewAccount: true, banned: false, withdrawnAt: null },
          { userId: "n4", signalKind: "disagree", isNewAccount: true, banned: false, withdrawnAt: null },
        ],
      }),
    ],
    NOW,
  );
  assert.equal(belowThreshold.state, "verified");
  assert.equal(belowThreshold.hasSplitNotice, false);
  assert.equal(belowThreshold.entries[0]!.disagreeWeight, 4.8);

  const atThreshold = decidePlaceRoleDisplay(
    [
      verifiedClaim({
        signals: [
          { userId: "u1", signalKind: "disagree", isNewAccount: false, banned: false, withdrawnAt: null },
          { userId: "u2", signalKind: "disagree", isNewAccount: false, banned: false, withdrawnAt: null },
          { userId: "u3", signalKind: "disagree", isNewAccount: false, banned: false, withdrawnAt: null },
          { userId: "u4", signalKind: "disagree", isNewAccount: false, banned: false, withdrawnAt: null },
          { userId: "n1", signalKind: "disagree", isNewAccount: true, banned: false, withdrawnAt: null },
          { userId: "n2", signalKind: "disagree", isNewAccount: true, banned: false, withdrawnAt: null },
          { userId: "n3", signalKind: "disagree", isNewAccount: true, banned: false, withdrawnAt: null },
          { userId: "n4", signalKind: "disagree", isNewAccount: true, banned: false, withdrawnAt: null },
          { userId: "n5", signalKind: "disagree", isNewAccount: true, banned: false, withdrawnAt: null },
        ],
      }),
    ],
    NOW,
  );
  assert.equal(atThreshold.state, "split");
  assert.equal(atThreshold.hasSplitNotice, true);
  assert.equal(atThreshold.entries[0]!.disagreeWeight, 5);
  assert.equal(atThreshold.entries[0]!.showContactLink, true);

  const offeredWithHeavyDisagree = decidePlaceRoleDisplay(
    [
      baseClaim({
        signals: [
          { userId: "u1", signalKind: "disagree", isNewAccount: false, banned: false, withdrawnAt: null },
          { userId: "u2", signalKind: "disagree", isNewAccount: false, banned: false, withdrawnAt: null },
          { userId: "u3", signalKind: "disagree", isNewAccount: false, banned: false, withdrawnAt: null },
          { userId: "u4", signalKind: "disagree", isNewAccount: false, banned: false, withdrawnAt: null },
          { userId: "u5", signalKind: "disagree", isNewAccount: false, banned: false, withdrawnAt: null },
          { userId: "u6", signalKind: "disagree", isNewAccount: false, banned: false, withdrawnAt: null },
        ],
      }),
    ],
    NOW,
  );
  assert.equal(offeredWithHeavyDisagree.state, "offered");
  assert.equal(offeredWithHeavyDisagree.hasSplitNotice, false);
  assert.equal(offeredWithHeavyDisagree.entries[0]!.disagreeWeight, 6);
  assert.equal(offeredWithHeavyDisagree.entries[0]!.showContactLink, false);

  const splitWithCompetingOffer = decidePlaceRoleDisplay(
    [
      baseClaim({
        claimId: "clm_competing",
        role: "contact",
        orgLabel: "対抗申し出団体",
        contactUrl: "https://competing.example.jp/contact",
      }),
      verifiedClaim({
        claimId: "clm_verified_side",
        orgLabel: "確認済み側",
        signals: [
          { userId: "u1", signalKind: "disagree", isNewAccount: false, banned: false, withdrawnAt: null },
          { userId: "u2", signalKind: "disagree", isNewAccount: false, banned: false, withdrawnAt: null },
          { userId: "u3", signalKind: "disagree", isNewAccount: false, banned: false, withdrawnAt: null },
          { userId: "u4", signalKind: "disagree", isNewAccount: false, banned: false, withdrawnAt: null },
          { userId: "u5", signalKind: "disagree", isNewAccount: false, banned: false, withdrawnAt: null },
        ],
      }),
    ],
    NOW,
  );
  assert.equal(splitWithCompetingOffer.state, "split");
  assert.equal(splitWithCompetingOffer.hasSplitNotice, true);
  assert.deepEqual(
    splitWithCompetingOffer.primaryEntries.map((e) => ({ claimId: e.claimId, showContactLink: e.showContactLink })),
    [
      { claimId: "clm_verified_side", showContactLink: true },
      { claimId: "clm_competing", showContactLink: false },
    ],
  );
});

test("excludes banned users and withdrawn signals; applies 0.2 weight for new accounts", () => {
  const out = decidePlaceRoleDisplay(
    [
      verifiedClaim({
        signals: [
          { userId: "u_ban1", signalKind: "disagree", isNewAccount: false, banned: true, withdrawnAt: null },
          { userId: "u_ban2", signalKind: "disagree", isNewAccount: false, banned: true, withdrawnAt: null },
          { userId: "u_ban3", signalKind: "disagree", isNewAccount: false, banned: true, withdrawnAt: null },
          { userId: "u_ban4", signalKind: "disagree", isNewAccount: false, banned: true, withdrawnAt: null },
          { userId: "u_ban5", signalKind: "disagree", isNewAccount: false, banned: true, withdrawnAt: null },
          { userId: "u_withdrawn", signalKind: "disagree", isNewAccount: false, banned: false, withdrawnAt: "2026-11-29T00:00:00Z" },
          { userId: "u_new1", signalKind: "disagree", isNewAccount: true, banned: false, withdrawnAt: null },
          { userId: "u_new2", signalKind: "disagree", isNewAccount: true, banned: false, withdrawnAt: null },
        ],
      }),
    ],
    NOW,
  );
  assert.equal(out.state, "verified");
  assert.equal(out.hasSplitNotice, false);
  assert.equal(out.entries[0]!.disagreeWeight, 0.4);
});

test("multi-domain organization keeps verified when latest domainCheck email expires but another valid matched domainCheck remains active", () => {
  const out = decidePlaceRoleDisplay(
    [
      baseClaim({
        role: "contact",
        contactUrl: "https://group.example.jp/contact",
        validTo: "2027-08-01T00:00:00Z",
        authorityValidTo: "2027-09-01T00:00:00Z",
        orgEmails: [
          {
            domain: "old.example.jp",
            isFreeMail: false,
            verifiedAt: "2025-11-01T00:00:00Z",
            verificationExpiresAt: "2026-11-15T00:00:00Z",
          },
          {
            domain: "group.example.jp",
            isFreeMail: false,
            verifiedAt: "2026-10-01T00:00:00Z",
            verificationExpiresAt: "2027-05-01T00:00:00Z",
          },
        ],
        domainChecks: [
          {
            sourceKind: "official_site",
            result: "match",
            orgEmailDomain: "group.example.jp",
            observedSiteDomain: "group.example.jp",
            listingNameMatch: true,
            checkedAt: "2026-10-02T00:00:00Z",
          },
          {
            sourceKind: "google_maps_listing",
            result: "match",
            orgEmailDomain: "old.example.jp",
            observedSiteDomain: "old.example.jp",
            listingNameMatch: true,
            checkedAt: "2026-11-20T00:00:00Z",
          },
        ],
      }),
    ],
    NOW,
  );
  assert.equal(out.state, "verified");
  assert.equal(out.entries[0]!.showContactLink, true);
  assert.equal(out.entries[0]!.expiresAt, "2027-05-01T00:00:00Z");

  const bothActive = decidePlaceRoleDisplay(
    [
      baseClaim({
        validTo: "2027-11-01T00:00:00Z",
        authorityValidTo: "2027-11-01T00:00:00Z",
        orgEmails: [
          {
            domain: "a.example.jp",
            isFreeMail: false,
            verifiedAt: "2026-03-01T00:00:00Z",
            verificationExpiresAt: "2027-03-01T00:00:00Z",
          },
          {
            domain: "b.example.jp",
            isFreeMail: false,
            verifiedAt: "2026-09-01T00:00:00Z",
            verificationExpiresAt: "2027-09-01T00:00:00Z",
          },
        ],
        domainChecks: [
          {
            sourceKind: "official_site",
            result: "match",
            orgEmailDomain: "a.example.jp",
            observedSiteDomain: "a.example.jp",
            listingNameMatch: true,
            checkedAt: "2026-10-01T00:00:00Z",
          },
          {
            sourceKind: "official_site",
            result: "match",
            orgEmailDomain: "b.example.jp",
            observedSiteDomain: "b.example.jp",
            listingNameMatch: true,
            checkedAt: "2026-10-02T00:00:00Z",
          },
        ],
      }),
    ],
    NOW,
  );
  assert.equal(bothActive.state, "verified");
  assert.equal(bothActive.entries[0]!.expiresAt, "2027-09-01T00:00:00Z");

  const publicRegisterMatch = decidePlaceRoleDisplay(
    [
      baseClaim({
        role: "contact",
        contactUrl: "https://city.example.jp/park",
        validTo: "2027-10-01T00:00:00Z",
        authorityValidTo: "2027-08-01T00:00:00Z",
        orgEmails: [
          {
            domain: "gmail.com",
            isFreeMail: true,
            verifiedAt: "2026-11-01T00:00:00Z",
            verificationExpiresAt: "2027-11-01T00:00:00Z",
          },
        ],
        domainChecks: [
          {
            sourceKind: "municipal_list",
            result: "match",
            orgEmailDomain: null,
            observedSiteDomain: "city.example.jp",
            listingNameMatch: true,
            checkedAt: "2026-11-05T00:00:00Z",
          },
        ],
      }),
    ],
    NOW,
  );
  assert.equal(publicRegisterMatch.state, "verified");
  assert.equal(publicRegisterMatch.entries[0]!.showContactLink, true);
  assert.equal(publicRegisterMatch.entries[0]!.expiresAt, "2027-08-01T00:00:00Z");
});

test("multi-domain organization expires when all matched domains expire and stays offered if re-check fails with mismatch", () => {
  const allExpired = decidePlaceRoleDisplay(
    [
      baseClaim({
        validTo: "2027-08-01T00:00:00Z",
        authorityValidTo: "2027-09-01T00:00:00Z",
        orgEmails: [
          {
            domain: "old.example.jp",
            isFreeMail: false,
            verifiedAt: "2025-01-01T00:00:00Z",
            verificationExpiresAt: "2026-01-01T00:00:00Z",
          },
          {
            domain: "group.example.jp",
            isFreeMail: false,
            verifiedAt: "2025-11-01T00:00:00Z",
            verificationExpiresAt: "2026-11-15T00:00:00Z",
          },
        ],
        domainChecks: [
          {
            sourceKind: "official_site",
            result: "match",
            orgEmailDomain: "old.example.jp",
            observedSiteDomain: "old.example.jp",
            listingNameMatch: true,
            checkedAt: "2026-02-01T00:00:00Z",
          },
          {
            sourceKind: "official_site",
            result: "match",
            orgEmailDomain: "group.example.jp",
            observedSiteDomain: "group.example.jp",
            listingNameMatch: true,
            checkedAt: "2026-11-01T00:00:00Z",
          },
        ],
      }),
    ],
    NOW,
  );
  assert.equal(allExpired.state, "expired");
  assert.equal(allExpired.entries[0]!.expiresAt, "2026-11-15T00:00:00Z");
  assert.equal(allExpired.entries[0]!.isDimmed, true);

  const recheckedMismatch = decidePlaceRoleDisplay(
    [
      baseClaim({
        orgEmails: [
          {
            domain: "old.example.jp",
            isFreeMail: false,
            verifiedAt: "2026-01-01T00:00:00Z",
            verificationExpiresAt: "2027-01-01T00:00:00Z",
          },
        ],
        domainChecks: [
          {
            sourceKind: "official_site",
            result: "match",
            orgEmailDomain: "old.example.jp",
            observedSiteDomain: "old.example.jp",
            listingNameMatch: true,
            checkedAt: "2026-10-01T00:00:00Z",
          },
          {
            sourceKind: "official_site",
            result: "mismatch",
            orgEmailDomain: "old.example.jp",
            observedSiteDomain: "other.example.jp",
            listingNameMatch: true,
            checkedAt: "2026-11-10T00:00:00Z",
          },
        ],
      }),
    ],
    NOW,
  );
  assert.equal(recheckedMismatch.state, "offered");
  assert.equal(recheckedMismatch.entries[0]!.showContactLink, false);
});

test("3-element expiry takes the minimum of authorityValidTo, validTo, and email verification expiry", () => {
  const authorityEarliest = decidePlaceRoleDisplay(
    [
      verifiedClaim({
        authorityValidTo: "2027-03-01T00:00:00Z",
        validTo: "2027-09-01T00:00:00Z",
        orgEmails: [
          {
            domain: "renri.example.jp",
            isFreeMail: false,
            verifiedAt: "2026-11-01T00:00:00Z",
            verificationExpiresAt: "2027-06-01T00:00:00Z",
          },
        ],
      }),
    ],
    NOW,
  );
  assert.equal(authorityEarliest.state, "verified");
  assert.equal(authorityEarliest.entries[0]!.expiresAt, "2027-03-01T00:00:00Z");

  const authorityExpiredOnly = decidePlaceRoleDisplay(
    [
      verifiedClaim({
        authorityValidTo: "2026-11-15T00:00:00Z",
        validTo: null,
        orgEmails: [
          {
            domain: "renri.example.jp",
            isFreeMail: false,
            verifiedAt: "2026-11-01T00:00:00Z",
            verificationExpiresAt: "2027-06-01T00:00:00Z",
          },
        ],
      }),
    ],
    NOW,
  );
  assert.equal(authorityExpiredOnly.state, "expired");
  assert.equal(authorityExpiredOnly.entries[0]!.expiresAt, "2026-11-15T00:00:00Z");
  assert.equal(authorityExpiredOnly.entries[0]!.isDimmed, true);
  assert.equal(authorityExpiredOnly.entries[0]!.showContactLink, false);

  const delegationEarliest = decidePlaceRoleDisplay(
    [
      verifiedClaim({
        authorityValidTo: "2027-11-01T00:00:00Z",
        validTo: "2027-02-01T00:00:00Z",
        orgEmails: [
          {
            domain: "renri.example.jp",
            isFreeMail: false,
            verifiedAt: "2026-11-01T00:00:00Z",
            verificationExpiresAt: "2027-06-01T00:00:00Z",
          },
        ],
      }),
    ],
    NOW,
  );
  assert.equal(delegationEarliest.state, "verified");
  assert.equal(delegationEarliest.entries[0]!.expiresAt, "2027-02-01T00:00:00Z");
});

test("multiple separates primary verified entry from folded otherEntries sorted by votes, and same-scope verified stewards split", () => {
  const multi = decidePlaceRoleDisplay(
    [
      baseClaim({
        claimId: "clm_low",
        role: "steward",
        orgLabel: "票少なめ",
        signals: [{ userId: "u1", signalKind: "agree", isNewAccount: false, banned: false, withdrawnAt: null }],
      }),
      verifiedClaim({ claimId: "clm_main", role: "steward", orgLabel: "確認済み主表示" }),
      baseClaim({
        claimId: "clm_high",
        role: "steward",
        orgLabel: "票多め",
        signals: [
          { userId: "u1", signalKind: "agree", isNewAccount: false, banned: false, withdrawnAt: null },
          { userId: "u2", signalKind: "agree", isNewAccount: false, banned: false, withdrawnAt: null },
          { userId: "u3", signalKind: "agree", isNewAccount: false, banned: false, withdrawnAt: null },
        ],
      }),
    ],
    NOW,
  );
  assert.equal(multi.state, "multiple");
  assert.deepEqual(
    multi.primaryEntries.map((e) => ({ claimId: e.claimId, placement: e.placement, status: e.status })),
    [{ claimId: "clm_main", placement: "primary", status: "verified" }],
  );
  assert.deepEqual(
    multi.otherEntries.map((e) => ({ claimId: e.claimId, placement: e.placement, status: e.status })),
    [
      { claimId: "clm_high", placement: "other", status: "offered" },
      { claimId: "clm_low", placement: "other", status: "offered" },
    ],
  );

  const conflict = decidePlaceRoleDisplay(
    [
      verifiedClaim({ claimId: "clm_v1", role: "steward", orgLabel: "団体1", scopeKey: "whole" }),
      verifiedClaim({ claimId: "clm_v2", role: "steward", orgLabel: "団体2", scopeKey: "whole" }),
    ],
    NOW,
  );
  assert.equal(conflict.state, "split");
  assert.equal(conflict.hasSplitNotice, true);
  assert.equal(conflict.primaryEntries.length, 2);
  assert.equal(conflict.otherEntries.length, 0);
});

test("withdrawn non-public claim is hidden while active public claim on same place remains visible", () => {
  const out = decidePlaceRoleDisplay(
    [
      baseClaim({ claimId: "clm_withdrawn", visibility: "private", authorityRevoked: true, hasPriorPublicRevision: true }),
      verifiedClaim({ claimId: "clm_active", orgLabel: "現行団体" }),
    ],
    NOW,
  );
  assert.equal(out.state, "verified");
  assert.deepEqual(
    out.entries.map((e) => e.claimId),
    ["clm_active"],
  );
});

test("readPlaceRoleClaims assembles PlaceRoleClaimInput[] read-only from Core DB tables and resolves display states", async (t) => {
  const db = openCoreTestDb(true);
  t.after(() => db.close());
  const d1 = readOnlyD1Wrap(db);

  assert.deepEqual(await readPlaceRoleClaims(d1, "plc_empty", { nowIso: NOW }), []);
  assert.equal((await readPlaceRoleDisplay(d1, "plc_empty", NOW)).state, "none");

  db.exec(`
    INSERT INTO auth_users(user_id, email, display_name, banned, created_at)
    VALUES
      ('usr_old_1', 'o1@example.jp', '古参1', 0, '2026-01-01T00:00:00Z'),
      ('usr_old_2', 'o2@example.jp', '古参2', 0, '2026-02-01T00:00:00Z'),
      ('usr_new_1', 'n1@example.jp', '新規1', 0, '2026-11-20 00:00:00'),
      ('usr_banned', 'b1@example.jp', '停止', 1, '2025-01-01T00:00:00Z');

    INSERT INTO zukan_subject_identities(subject_id, tenant_id, subject_kind, metadata_json)
    VALUES
      ('place:plc_park', 'zukan', 'place', '{"displayName":"テスト公園"}'),
      ('nocosil-org:org_1', 'zukan', 'organization', '{"displayName":"連理管理会","orgEmails":[{"domain":"old.renri.jp","isFreeMail":false,"verifiedAt":"2025-11-01T00:00:00Z","verificationExpiresAt":"2026-11-15T00:00:00Z"},{"domain":"group.renri.jp","isFreeMail":false,"verifiedAt":"2026-10-01T00:00:00Z","verificationExpiresAt":"2027-07-01T00:00:00Z"}]}'),
      ('nocosil-org:org_2', 'zukan', 'organization', '{"displayName":"地域観察クラブ"}');

    INSERT INTO zukan_value_artifacts(artifact_id, value_json, value_text)
    VALUES
      ('art_1', '{"orgSubjectId":"nocosil-org:org_1","contactUrl":"https://group.renri.jp/contact"}', 'nocosil-org:org_1'),
      ('art_2', '{"orgSubjectId":"nocosil-org:org_2"}', 'nocosil-org:org_2'),
      ('art_3', '{"orgSubjectId":"nocosil-org:org_1","contactUrl":"https://group.renri.jp/inquiry"}', NULL);

    INSERT INTO zukan_claims(claim_id, subject_id, predicate_uri, predicate_version, tenant_id, workspace_id)
    VALUES
      ('clm_steward_1', 'place:plc_park', 'zukan:place.steward', 1, 'zukan', NULL),
      ('clm_activity_2', 'place:plc_park', 'zukan:place.activity_org', 1, 'zukan', NULL),
      ('clm_contact_3', 'place:plc_park', 'zukan:place.contact', 1, 'zukan', NULL);

    INSERT INTO zukan_claim_revisions(claim_revision_id, claim_id, revision, predicate_uri, predicate_version, value_artifact_id, asserted_by_subject_id, polarity, valid_from, valid_to, observed_at, visibility)
    VALUES
      ('rev_s1_1', 'clm_steward_1', 1, 'zukan:place.steward', 1, 'art_1', 'nocosil-org:org_1', 'positive', '2026-11-01T00:00:00Z', '2027-11-01T00:00:00Z', '2026-11-01T00:00:00Z', 'public'),
      ('rev_a2_1', 'clm_activity_2', 1, 'zukan:place.activity_org', 1, 'art_2', 'nocosil-org:org_2', 'positive', '2026-11-05T00:00:00Z', NULL, '2026-11-05T00:00:00Z', 'public'),
      ('rev_c3_1', 'clm_contact_3', 1, 'zukan:place.contact', 1, 'art_3', 'nocosil-org:org_1', 'positive', '2026-11-02T00:00:00Z', '2027-11-02T00:00:00Z', '2026-11-02T00:00:00Z', 'public');

    INSERT INTO zukan_trust_anchors(trust_anchor_id, tenant_id, anchor_method, external_reference, assurance_level, valid_from, valid_to, policy_version)
    VALUES
      ('ta_1', 'zukan', 'official_domain', 'chk_group', 80, '2026-11-01T00:00:00Z', '2027-11-01T00:00:00Z', 'v1');

    INSERT INTO zukan_authority_assertions(authority_assertion_id, authority_subject_id, trust_anchor_id, predicate_uri, predicate_version, subject_scope_json, valid_from, valid_to)
    VALUES
      ('aa_1', 'nocosil-org:org_1', 'ta_1', 'zukan:place.steward', 1, '{"scopeKey":"main_park"}', '2026-11-01T00:00:00Z', '2027-05-01T00:00:00Z');

    INSERT INTO zukan_claim_authority_links(claim_revision_id, authority_assertion_id)
    VALUES ('rev_s1_1', 'aa_1');

    INSERT INTO place_role_domain_checks(check_id, claim_id, source_kind, source_url_sha256, source_host, observed_site_domain, org_email_domain, listing_name_match, result, checker, policy_version, checked_at)
    VALUES
      ('chk_group', 'clm_steward_1', 'official_site', '${"a".repeat(64)}', 'group.renri.jp', 'group.renri.jp', 'group.renri.jp', 1, 'match', 'ai_browser', 'v1', '2026-10-05T00:00:00Z'),
      ('chk_old', 'clm_steward_1', 'google_maps_listing', '${"b".repeat(64)}', 'maps.google.com', 'old.renri.jp', 'old.renri.jp', 1, 'match', 'ai_browser', 'v1', '2026-11-20T00:00:00Z');

    INSERT INTO place_role_signals(signal_id, claim_id, user_id, signal_kind, as_of, created_at, withdrawn_at)
    VALUES
      ('sig_1', 'clm_steward_1', 'usr_old_1', 'disagree', '2026-11-25T00:00:00Z', '2026-11-25T00:00:00Z', NULL),
      ('sig_2', 'clm_steward_1', 'usr_new_1', 'disagree', '2026-11-26T00:00:00Z', '2026-11-26T00:00:00Z', NULL),
      ('sig_3', 'clm_steward_1', 'usr_banned', 'disagree', '2026-11-27T00:00:00Z', '2026-11-27T00:00:00Z', NULL),
      ('sig_4', 'clm_steward_1', 'usr_old_2', 'disagree', '2026-11-28T00:00:00Z', '2026-11-28T00:00:00Z', '2026-11-29T00:00:00Z'),
      ('sig_5', 'clm_activity_2', 'usr_old_1', 'agree', '2026-11-25T00:00:00Z', '2026-11-25T00:00:00Z', NULL);
  `);

  const claims = await readPlaceRoleClaims(d1, "plc_park", { nowIso: NOW });
  assert.equal(claims.length, 3);

  const c1 = claims.find((c) => c.claimId === "clm_steward_1")!;
  assert.equal(c1.role, "steward");
  assert.equal(c1.orgLabel, "連理管理会");
  assert.equal(c1.contactUrl, "https://group.renri.jp/contact");
  assert.equal(c1.authorityValidTo, "2027-05-01T00:00:00Z");
  assert.equal(c1.scopeKey, "main_park");
  assert.equal(c1.domainChecks.length, 2);
  assert.equal(c1.signals.length, 4);
  assert.equal(c1.signals.find((s) => s.userId === "usr_new_1")!.isNewAccount, true);
  assert.equal(c1.signals.find((s) => s.userId === "usr_old_1")!.isNewAccount, false);
  assert.equal(c1.signals.find((s) => s.userId === "usr_banned")!.banned, true);

  const c2 = claims.find((c) => c.claimId === "clm_activity_2")!;
  assert.equal(c2.role, "activity_org");
  assert.equal(c2.orgLabel, "地域観察クラブ");

  const c3 = claims.find((c) => c.claimId === "clm_contact_3")!;
  assert.equal(c3.role, "contact");
  assert.equal(c3.orgLabel, "連理管理会");
  assert.equal(c3.contactUrl, "https://group.renri.jp/inquiry");

  const decision = decidePlaceRoleDisplay(claims, NOW);
  assert.equal(decision.state, "multiple");
  assert.equal(decision.primaryEntries.length, 1);
  assert.equal(decision.primaryEntries[0]!.claimId, "clm_steward_1");
  assert.equal(decision.primaryEntries[0]!.status, "verified");
  assert.equal(decision.primaryEntries[0]!.expiresAt, "2027-05-01T00:00:00Z");
  assert.equal(decision.primaryEntries[0]!.disagreeWeight, 1.2);
  assert.equal(decision.primaryEntries[0]!.showContactLink, true);
  assert.equal(decision.otherEntries.length, 2);
  assert.equal(decision.otherEntries[0]!.claimId, "clm_activity_2");
  assert.equal(decision.otherEntries[0]!.agreeWeight, 1);
  assert.equal(decision.otherEntries[1]!.claimId, "clm_contact_3");

  db.exec(`
    INSERT INTO zukan_dispute_cases(dispute_case_id, subject_id, predicate_uri, predicate_version, opened_at, details_json)
    VALUES ('disp_1', 'place:plc_park', 'zukan:place.steward', 1, '2026-11-29T00:00:00Z', '{"claimId":"clm_steward_1"}');
    INSERT INTO zukan_dispute_case_events(dispute_case_event_id, dispute_case_id, event_type, recorded_at)
    VALUES ('de_1', 'disp_1', 'opened', '2026-11-29T00:00:00Z');
  `);

  const splitDecision = await readPlaceRoleDisplay(d1, "plc_park", NOW);
  assert.equal(splitDecision.state, "split");
  assert.equal(splitDecision.hasSplitNotice, true);
  assert.equal(splitDecision.primaryEntries[0]!.showContactLink, true);

  db.exec(`
    INSERT INTO zukan_dispute_case_events(dispute_case_event_id, dispute_case_id, event_type, recorded_at)
    VALUES ('de_2', 'disp_1', 'resolved', '2026-11-30T00:00:00Z');
  `);

  const resolvedDecision = await readPlaceRoleDisplay(d1, "plc_park", NOW);
  assert.equal(resolvedDecision.state, "multiple");
  assert.equal(resolvedDecision.hasSplitNotice, false);
});

test("readPlaceRoleClaims handles canonical withdrawal (revocation event + non-public revision) and DB without auth_users table", async (t) => {
  const db = openCoreTestDb(false);
  t.after(() => db.close());
  const d1 = readOnlyD1Wrap(db);

  db.exec(`
    INSERT INTO zukan_subject_identities(subject_id, tenant_id, subject_kind, metadata_json)
    VALUES
      ('place:plc_w', 'zukan', 'place', '{}'),
      ('nocosil-org:org_w', 'zukan', 'organization', '{"displayName":"取り下げ団体"}');

    INSERT INTO zukan_claims(claim_id, subject_id, predicate_uri, predicate_version, tenant_id, workspace_id)
    VALUES ('clm_w', 'place:plc_w', 'zukan:place.steward', 1, 'zukan', NULL);

    INSERT INTO zukan_claim_revisions(claim_revision_id, claim_id, revision, predicate_uri, predicate_version, asserted_by_subject_id, polarity, valid_from, observed_at, visibility)
    VALUES
      ('rev_w_1', 'clm_w', 1, 'zukan:place.steward', 1, 'nocosil-org:org_w', 'positive', '2026-11-01T00:00:00Z', '2026-11-01T00:00:00Z', 'public');

    INSERT INTO zukan_trust_anchors(trust_anchor_id, tenant_id, anchor_method, external_reference, assurance_level, valid_from, policy_version)
    VALUES ('ta_w', 'zukan', 'official_domain', 'chk_w', 80, '2026-11-01T00:00:00Z', 'v1');

    INSERT INTO zukan_authority_assertions(authority_assertion_id, authority_subject_id, trust_anchor_id, predicate_uri, predicate_version, valid_from, valid_to)
    VALUES ('aa_w', 'nocosil-org:org_w', 'ta_w', 'zukan:place.steward', 1, '2026-11-01T00:00:00Z', '2027-11-01T00:00:00Z');

    INSERT INTO zukan_claim_authority_links(claim_revision_id, authority_assertion_id)
    VALUES ('rev_w_1', 'aa_w');

    INSERT INTO zukan_authority_revocation_events(revocation_event_id, authority_assertion_id, revocation_mode, effective_at, reason)
    VALUES ('revk_w', 'aa_w', 'prospective', '2026-11-20T00:00:00Z', 'org_withdrawn');

    INSERT INTO zukan_claim_revisions(claim_revision_id, claim_id, revision, predicate_uri, predicate_version, asserted_by_subject_id, polarity, valid_from, observed_at, visibility, supersedes_claim_revision_id)
    VALUES
      ('rev_w_2', 'clm_w', 2, 'zukan:place.steward', 1, 'nocosil-org:org_w', 'positive', '2026-11-20T00:00:00Z', '2026-11-20T00:00:00Z', 'private', 'rev_w_1');

    INSERT INTO place_role_signals(signal_id, claim_id, user_id, signal_kind, as_of, created_at)
    VALUES ('sig_w1', 'clm_w', 'usr_any', 'agree', '2026-11-02T00:00:00Z', '2026-11-02T00:00:00Z');
  `);

  const claims = await readPlaceRoleClaims(d1, "place:plc_w", { nowIso: NOW });
  assert.equal(claims.length, 1);
  assert.equal(claims[0]!.visibility, "private");
  assert.equal(claims[0]!.hasPriorPublicRevision, true);
  assert.equal(claims[0]!.authorityRevoked, true);

  const decision = decidePlaceRoleDisplay(claims, NOW);
  assert.equal(decision.state, "withdrawn");
  assert.equal(decision.entries.length, 0);
  assert.equal(decision.primaryEntries.length, 0);
  assert.equal(decision.otherEntries.length, 0);
});
