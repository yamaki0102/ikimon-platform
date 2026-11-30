/**
 * Pure 7-state display decision for place roles (PR2: no runtime callers yet).
 */

export type PlaceRoleKind = "steward" | "activity_org" | "contact";

export type PlaceRoleDisplayState =
  | "none"
  | "offered"
  | "verified"
  | "multiple"
  | "split"
  | "expired"
  | "withdrawn";

export type PlaceRoleOrgEmailInput = {
  domain: string;
  isFreeMail: boolean;
  verifiedAt: string | null;
  verificationExpiresAt: string | null;
};

export type PlaceRoleDomainCheckInput = {
  result: "match" | "mismatch" | "no_website" | "unreadable" | "free_mail" | "name_mismatch";
  orgEmailDomain: string | null;
  observedSiteDomain: string | null;
  listingNameMatch: boolean;
  checkedAt: string;
};

export type PlaceRoleSignalInput = {
  userId: string;
  signalKind: "propose" | "agree" | "disagree";
  isNewAccount: boolean;
  banned: boolean;
  withdrawnAt: string | null;
};

export type PlaceRoleClaimInput = {
  claimId: string;
  role: PlaceRoleKind;
  orgLabel: string;
  workspaceId: string | null;
  visibility: "private" | "workspace" | "internal" | "public_candidate" | "public";
  polarity: "positive" | "negative";
  validFrom: string;
  validTo: string | null;
  contactUrl: string | null;
  orgEmails: readonly PlaceRoleOrgEmailInput[];
  domainChecks: readonly PlaceRoleDomainCheckInput[];
  signals: readonly PlaceRoleSignalInput[];
  disputeStatus: "none" | "open" | "resolved";
};

export type PlaceRoleDisplayEntry = {
  claimId: string;
  role: PlaceRoleKind;
  orgLabel: string;
  status: "verified" | "offered" | "expired";
  expiresAt: string | null;
  showContactLink: boolean;
  isDimmed: boolean;
  agreeWeight: number;
  disagreeWeight: number;
};

export type PlaceRoleDecision = {
  state: PlaceRoleDisplayState;
  entries: PlaceRoleDisplayEntry[];
  hasSplitNotice: boolean;
};

export const DISAGREE_SPLIT_THRESHOLD = 2;

export function earliestExpiryIso(candidates: ReadonlyArray<string | null | undefined>): string | null {
  let best: string | null = null;
  let bestMs = Infinity;
  for (const raw of candidates) {
    if (!raw) continue;
    const ms = Date.parse(raw);
    if (!Number.isFinite(ms)) continue;
    if (ms < bestMs) {
      bestMs = ms;
      best = raw;
    }
  }
  return best;
}

function signalWeights(signals: readonly PlaceRoleSignalInput[]): { agreeWeight: number; disagreeWeight: number } {
  let agreeWeight = 0;
  let disagreeWeight = 0;
  for (const s of signals) {
    if (s.banned || s.withdrawnAt !== null) continue;
    const w = s.isNewAccount ? 0.2 : 1;
    if (s.signalKind === "agree") agreeWeight += w;
    else if (s.signalKind === "disagree") disagreeWeight += w;
  }
  return {
    agreeWeight: Math.round(agreeWeight * 1000) / 1000,
    disagreeWeight: Math.round(disagreeWeight * 1000) / 1000,
  };
}

function matchingEmailForClaim(
  claim: PlaceRoleClaimInput,
  nowMs: number,
): { matched: boolean; validEmailExpiry: string | null; expiredEmailExpiry: string | null } {
  const matchChecks = [...claim.domainChecks]
    .filter((c) => c.result === "match" && c.listingNameMatch && c.orgEmailDomain)
    .sort((a, b) => (a.checkedAt < b.checkedAt ? 1 : -1));
  if (matchChecks.length === 0) {
    return { matched: false, validEmailExpiry: null, expiredEmailExpiry: null };
  }
  const latestCheck = matchChecks[0]!;
  const matchedDomain = latestCheck.orgEmailDomain!.toLowerCase();
  const matchingEmails = claim.orgEmails.filter(
    (e) => !e.isFreeMail && e.verifiedAt !== null && e.domain.toLowerCase() === matchedDomain,
  );
  if (matchingEmails.length === 0) {
    return { matched: false, validEmailExpiry: null, expiredEmailExpiry: null };
  }
  const activeEmails = matchingEmails.filter((e) => e.verificationExpiresAt === null || Date.parse(e.verificationExpiresAt) > nowMs);
  if (activeEmails.length > 0) {
    const earliestActive = earliestExpiryIso(activeEmails.map((e) => e.verificationExpiresAt));
    return { matched: true, validEmailExpiry: earliestActive, expiredEmailExpiry: null };
  }
  const latestExpired = earliestExpiryIso(matchingEmails.map((e) => e.verificationExpiresAt));
  return { matched: true, validEmailExpiry: null, expiredEmailExpiry: latestExpired };
}

/**
 * Decide which place role state and entries to render on a public place page.
 */
export function decidePlaceRoleDisplay(
  claims: readonly PlaceRoleClaimInput[],
  nowIso: string,
): PlaceRoleDecision {
  const nowMs = Date.parse(nowIso);
  const publicClaims = claims.filter((c) => c.workspaceId === null && c.visibility === "public");
  if (publicClaims.length === 0) {
    return { state: "none", entries: [], hasSplitNotice: false };
  }

  const positiveClaims = publicClaims.filter((c) => c.polarity === "positive");
  const hasWithdrawn = publicClaims.some((c) => c.polarity === "negative");
  if (positiveClaims.length === 0) {
    return { state: hasWithdrawn ? "withdrawn" : "none", entries: [], hasSplitNotice: false };
  }

  const evaluated = positiveClaims.map((claim) => {
    const { agreeWeight, disagreeWeight } = signalWeights(claim.signals);
    const emailMatch = matchingEmailForClaim(claim, nowMs);
    const claimExpired = claim.validTo !== null && Date.parse(claim.validTo) <= nowMs;
    const emailExpired = emailMatch.matched && emailMatch.validEmailExpiry === null && emailMatch.expiredEmailExpiry !== null;
    const expiresAt = earliestExpiryIso([
      claim.validTo,
      emailMatch.validEmailExpiry ?? emailMatch.expiredEmailExpiry,
    ]);
    const expired = claimExpired || emailExpired;
    const verified = !expired && emailMatch.matched;
    const status: PlaceRoleDisplayEntry["status"] = expired ? "expired" : verified ? "verified" : "offered";
    const splitTrigger = claim.disputeStatus === "open" || disagreeWeight >= DISAGREE_SPLIT_THRESHOLD;
    const entry: PlaceRoleDisplayEntry = {
      claimId: claim.claimId,
      role: claim.role,
      orgLabel: claim.orgLabel,
      status,
      expiresAt,
      showContactLink: status === "verified" && Boolean(claim.contactUrl),
      isDimmed: status === "expired",
      agreeWeight,
      disagreeWeight,
    };
    return { entry, splitTrigger };
  });

  const active = evaluated.filter((e) => e.entry.status !== "expired");
  const hasSplit = evaluated.some((e) => e.splitTrigger);

  if (active.length === 0) {
    return {
      state: "expired",
      entries: evaluated.map((e) => e.entry),
      hasSplitNotice: false,
    };
  }

  if (hasSplit) {
    return {
      state: "split",
      entries: active.map((e) => e.entry),
      hasSplitNotice: true,
    };
  }

  if (active.length > 1) {
    return {
      state: "multiple",
      entries: active.map((e) => e.entry),
      hasSplitNotice: false,
    };
  }

  const single = active[0]!.entry;
  return {
    state: single.status === "verified" ? "verified" : "offered",
    entries: [single],
    hasSplitNotice: false,
  };
}
