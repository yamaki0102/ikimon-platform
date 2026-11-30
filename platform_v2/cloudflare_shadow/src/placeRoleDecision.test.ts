import assert from "node:assert/strict";
import test from "node:test";
import {
  decidePlaceRoleDisplay,
  earliestExpiryIso,
  type PlaceRoleClaimInput,
  type PlaceRoleDisplayState,
} from "./placeRoleDecision";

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
  contactUrl: null,
  orgEmails: [],
  domainChecks: [],
  signals: [],
  disputeStatus: "none",
  ...overrides,
});

test("earliestExpiryIso returns the earliest non-null valid ISO date", () => {
  assert.equal(earliestExpiryIso(["2027-12-01T00:00:00Z", null, "2026-12-15T00:00:00Z"]), "2026-12-15T00:00:00Z");
  assert.equal(earliestExpiryIso([null, undefined]), null);
});

test("table of all 7 display states (none, offered, verified, multiple, split, expired, withdrawn)", () => {
  const cases: Array<{ name: string; claims: PlaceRoleClaimInput[]; expectedState: PlaceRoleDisplayState; expectedRetainedCount: number; expectedSplitNotice: boolean; expectedShowContact: boolean }> = [
    {
      name: "なし (none): no claims",
      claims: [],
      expectedState: "none",
      expectedRetainedCount: 0,
      expectedSplitNotice: false,
      expectedShowContact: false,
    },
    {
      name: "なし (none): non-public or non-null workspaceId claims ignored",
      claims: [baseClaim({ workspaceId: "ws_1" }), baseClaim({ claimId: "clm_priv", visibility: "internal" })],
      expectedState: "none",
      expectedRetainedCount: 0,
      expectedSplitNotice: false,
      expectedShowContact: false,
    },
    {
      name: "申し出 (offered): unverified or free-mail claim without match",
      claims: [baseClaim({
        role: "contact",
        contactUrl: "https://example.jp/contact",
        orgEmails: [{ domain: "gmail.com", isFreeMail: true, verifiedAt: "2026-11-01T00:00:00Z", verificationExpiresAt: "2027-11-01T00:00:00Z" }],
        domainChecks: [{ result: "free_mail", orgEmailDomain: "gmail.com", observedSiteDomain: "example.jp", listingNameMatch: true, checkedAt: "2026-11-02T00:00:00Z" }],
      })],
      expectedState: "offered",
      expectedRetainedCount: 1,
      expectedSplitNotice: false,
      expectedShowContact: false,
    },
    {
      name: "確認済み (verified): domain match + valid non-free email + valid deadline",
      claims: [baseClaim({
        role: "contact",
        contactUrl: "https://renri.example.jp/contact",
        orgEmails: [{ domain: "renri.example.jp", isFreeMail: false, verifiedAt: "2026-11-01T00:00:00Z", verificationExpiresAt: "2027-06-01T00:00:00Z" }],
        domainChecks: [{ result: "match", orgEmailDomain: "renri.example.jp", observedSiteDomain: "renri.example.jp", listingNameMatch: true, checkedAt: "2026-11-02T00:00:00Z" }],
      })],
      expectedState: "verified",
      expectedRetainedCount: 1,
      expectedSplitNotice: false,
      expectedShowContact: true,
    },
    {
      name: "複数 (multiple): two active co-existing orgs without conflict",
      claims: [
        baseClaim({ claimId: "clm_a", role: "activity_org", orgLabel: "A保存会" }),
        baseClaim({ claimId: "clm_b", role: "activity_org", orgLabel: "B観察会" }),
      ],
      expectedState: "multiple",
      expectedRetainedCount: 2,
      expectedSplitNotice: false,
      expectedShowContact: false,
    },
    {
      name: "割れ (split): retains verified entry with split notice (まっきー回答3)",
      claims: [
        baseClaim({
          claimId: "clm_verified",
          orgLabel: "確認済み団体",
          role: "contact",
          contactUrl: "https://ok.example.jp",
          orgEmails: [{ domain: "ok.example.jp", isFreeMail: false, verifiedAt: "2026-11-01T00:00:00Z", verificationExpiresAt: "2027-11-01T00:00:00Z" }],
          domainChecks: [{ result: "match", orgEmailDomain: "ok.example.jp", observedSiteDomain: "ok.example.jp", listingNameMatch: true, checkedAt: "2026-11-02T00:00:00Z" }],
          signals: [
            { userId: "u1", signalKind: "disagree", isNewAccount: false, banned: false, withdrawnAt: null },
            { userId: "u2", signalKind: "disagree", isNewAccount: false, banned: false, withdrawnAt: null },
          ],
          disputeStatus: "open",
        }),
      ],
      expectedState: "split",
      expectedRetainedCount: 1,
      expectedSplitNotice: true,
      expectedShowContact: true,
    },
    {
      name: "期限切れ (expired): claim or matched email expired (earliest date)",
      claims: [baseClaim({
        role: "contact",
        contactUrl: "https://renri.example.jp/contact",
        validTo: "2027-11-01T00:00:00Z",
        orgEmails: [{ domain: "renri.example.jp", isFreeMail: false, verifiedAt: "2025-11-01T00:00:00Z", verificationExpiresAt: "2026-11-01T00:00:00Z" }],
        domainChecks: [{ result: "match", orgEmailDomain: "renri.example.jp", observedSiteDomain: "renri.example.jp", listingNameMatch: true, checkedAt: "2026-11-02T00:00:00Z" }],
      })],
      expectedState: "expired",
      expectedRetainedCount: 1,
      expectedSplitNotice: false,
      expectedShowContact: false,
    },
    {
      name: "撤回 (withdrawn): negative polarity withdrawal hides entry",
      claims: [baseClaim({ polarity: "negative" })],
      expectedState: "withdrawn",
      expectedRetainedCount: 0,
      expectedSplitNotice: false,
      expectedShowContact: false,
    },
  ];

  for (const c of cases) {
    const out = decidePlaceRoleDisplay(c.claims, NOW);
    assert.equal(out.state, c.expectedState, c.name);
    assert.equal(out.entries.length, c.expectedRetainedCount, c.name);
    assert.equal(out.hasSplitNotice, c.expectedSplitNotice, c.name);
    assert.equal(out.entries.some((e) => e.showContactLink), c.expectedShowContact, c.name);
  }
});

test("excludes banned users and withdrawn signals; applies 0.2 weight for new accounts", () => {
  const out = decidePlaceRoleDisplay([
    baseClaim({
      orgEmails: [{ domain: "ok.example.jp", isFreeMail: false, verifiedAt: "2026-11-01T00:00:00Z", verificationExpiresAt: "2027-11-01T00:00:00Z" }],
      domainChecks: [{ result: "match", orgEmailDomain: "ok.example.jp", observedSiteDomain: "ok.example.jp", listingNameMatch: true, checkedAt: "2026-11-02T00:00:00Z" }],
      signals: [
        { userId: "u_ban1", signalKind: "disagree", isNewAccount: false, banned: true, withdrawnAt: null },
        { userId: "u_ban2", signalKind: "disagree", isNewAccount: false, banned: true, withdrawnAt: null },
        { userId: "u_withdrawn", signalKind: "disagree", isNewAccount: false, banned: false, withdrawnAt: "2026-11-29T00:00:00Z" },
        { userId: "u_new1", signalKind: "disagree", isNewAccount: true, banned: false, withdrawnAt: null },
        { userId: "u_new2", signalKind: "disagree", isNewAccount: true, banned: false, withdrawnAt: null },
      ],
    }),
  ], NOW);
  assert.equal(out.state, "verified");
  assert.equal(out.hasSplitNotice, false);
  assert.equal(out.entries[0]!.disagreeWeight, 0.4);
});

test("multi-domain organization keeps verified if at least one matching domain email remains valid", () => {
  const out = decidePlaceRoleDisplay([
    baseClaim({
      validTo: "2027-08-01T00:00:00Z",
      orgEmails: [
        { domain: "old.example.jp", isFreeMail: false, verifiedAt: "2025-01-01T00:00:00Z", verificationExpiresAt: "2026-01-01T00:00:00Z" },
        { domain: "group.example.jp", isFreeMail: false, verifiedAt: "2026-11-01T00:00:00Z", verificationExpiresAt: "2027-05-01T00:00:00Z" },
      ],
      domainChecks: [
        { result: "match", orgEmailDomain: "group.example.jp", observedSiteDomain: "group.example.jp", listingNameMatch: true, checkedAt: "2026-11-02T00:00:00Z" },
      ],
    }),
  ], NOW);
  assert.equal(out.state, "verified");
  assert.equal(out.entries[0]!.expiresAt, "2027-05-01T00:00:00Z");
});
