export type PlaceRoleKind = "steward" | "activity_org" | "contact";

export type PlaceRoleDisplayState =
  | "none"
  | "offered"
  | "verified"
  | "multiple"
  | "split"
  | "expired"
  | "withdrawn";

export type PlaceRoleDomainCheckSourceKind =
  | "google_maps_listing"
  | "apple_maps_listing"
  | "official_site"
  | "corporate_number_site"
  | "municipal_list";

export type PlaceRoleOrgEmailInput = {
  domain: string;
  isFreeMail: boolean;
  verifiedAt: string | null;
  verificationExpiresAt: string | null;
};

export type PlaceRoleDomainCheckInput = {
  sourceKind?: PlaceRoleDomainCheckSourceKind;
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
  authorityValidTo?: string | null;
  authorityRevoked?: boolean;
  hasPriorPublicRevision?: boolean;
  scopeKey?: string | null;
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
  placement: "primary" | "other";
  validFrom: string;
  scopeKey: string | null;
  expiresAt: string | null;
  showContactLink: boolean;
  isDimmed: boolean;
  agreeWeight: number;
  disagreeWeight: number;
};

export type PlaceRoleDecision = {
  state: PlaceRoleDisplayState;
  entries: PlaceRoleDisplayEntry[];
  primaryEntries: PlaceRoleDisplayEntry[];
  otherEntries: PlaceRoleDisplayEntry[];
  hasSplitNotice: boolean;
};

export const DISAGREE_SPLIT_THRESHOLD = 5;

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

function latestExpiryIso(candidates: ReadonlyArray<string | null | undefined>): string | null {
  let best: string | null = null;
  let bestMs = -Infinity;
  for (const raw of candidates) {
    if (!raw) continue;
    const ms = Date.parse(raw);
    if (!Number.isFinite(ms)) continue;
    if (ms > bestMs) {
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

function isPublicRegisterSource(sourceKind: PlaceRoleDomainCheckSourceKind | undefined): boolean {
  return sourceKind === "corporate_number_site" || sourceKind === "municipal_list";
}

function matchingVerificationForClaim(
  claim: PlaceRoleClaimInput,
  nowMs: number,
): { matched: boolean; validEmailExpiry: string | null; expiredEmailExpiry: string | null } {
  const latestByDomain = new Map<string, { check: PlaceRoleDomainCheckInput; ms: number; idx: number }>();
  const latestPublicRegister = new Map<PlaceRoleDomainCheckSourceKind, { check: PlaceRoleDomainCheckInput; ms: number; idx: number }>();

  for (let idx = 0; idx < claim.domainChecks.length; idx += 1) {
    const check = claim.domainChecks[idx]!;
    const ms = Date.parse(check.checkedAt);
    const comparableMs = Number.isFinite(ms) ? ms : -Infinity;

    if (isPublicRegisterSource(check.sourceKind)) {
      const kind = check.sourceKind!;
      const prev = latestPublicRegister.get(kind);
      if (!prev || comparableMs >= prev.ms) {
        latestPublicRegister.set(kind, { check, ms: comparableMs, idx });
      }
    }

    const domain = check.orgEmailDomain?.trim().toLowerCase() ?? "";
    if (!domain) continue;
    const prev = latestByDomain.get(domain);
    if (!prev || comparableMs >= prev.ms) {
      latestByDomain.set(domain, { check, ms: comparableMs, idx });
    }
  }

  const matchedDomains = new Set<string>();
  for (const [domain, { check }] of latestByDomain.entries()) {
    if (check.result === "match" && check.listingNameMatch) {
      matchedDomains.add(domain);
    }
  }

  const matchingEmails = matchedDomains.size === 0
    ? []
    : claim.orgEmails.filter(
        (e) => !e.isFreeMail && e.verifiedAt !== null && matchedDomains.has(e.domain.trim().toLowerCase()),
      );

  const activeEmails = matchingEmails.filter(
    (e) => e.verificationExpiresAt === null || Date.parse(e.verificationExpiresAt) > nowMs,
  );
  if (activeEmails.length > 0) {
    const hasOpenEnded = activeEmails.some((e) => e.verificationExpiresAt === null);
    const validEmailExpiry = hasOpenEnded
      ? null
      : latestExpiryIso(activeEmails.map((e) => e.verificationExpiresAt));
    return { matched: true, validEmailExpiry, expiredEmailExpiry: null };
  }

  for (const { check } of latestPublicRegister.values()) {
    if (check.result === "match" && check.listingNameMatch) {
      return { matched: true, validEmailExpiry: null, expiredEmailExpiry: null };
    }
  }

  if (matchingEmails.length > 0) {
    const expiredEmailExpiry = latestExpiryIso(matchingEmails.map((e) => e.verificationExpiresAt));
    return { matched: true, validEmailExpiry: null, expiredEmailExpiry };
  }

  return { matched: false, validEmailExpiry: null, expiredEmailExpiry: null };
}

function isWithdrawnClaim(claim: PlaceRoleClaimInput): boolean {
  if (claim.polarity === "negative") return true;
  if (claim.visibility !== "public") {
    return claim.authorityRevoked === true || claim.hasPriorPublicRevision === true;
  }
  return false;
}

function compareByVotes(a: PlaceRoleDisplayEntry, b: PlaceRoleDisplayEntry): number {
  const scoreDiff = (b.agreeWeight - b.disagreeWeight) - (a.agreeWeight - a.disagreeWeight);
  if (scoreDiff !== 0) return scoreDiff;
  return b.agreeWeight - a.agreeWeight;
}

function hasVerifiedStewardScopeConflict(entries: readonly PlaceRoleDisplayEntry[]): boolean {
  const seenScopes = new Set<string>();
  for (const entry of entries) {
    if (entry.status !== "verified" || entry.role !== "steward") continue;
    const normalizedScope = (entry.scopeKey ?? "").trim().toLowerCase();
    if (seenScopes.has(normalizedScope)) return true;
    seenScopes.add(normalizedScope);
  }
  return false;
}

export function decidePlaceRoleDisplay(
  claims: readonly PlaceRoleClaimInput[],
  nowIso: string,
): PlaceRoleDecision {
  const nowMs = Date.parse(nowIso);
  const placeScopedClaims = claims.filter((c) => c.workspaceId === null);
  if (placeScopedClaims.length === 0) {
    return { state: "none", entries: [], primaryEntries: [], otherEntries: [], hasSplitNotice: false };
  }

  const hasWithdrawn = placeScopedClaims.some((c) => isWithdrawnClaim(c));
  const publicPositiveClaims = placeScopedClaims.filter(
    (c) => c.visibility === "public" && c.polarity === "positive",
  );
  if (publicPositiveClaims.length === 0) {
    return {
      state: hasWithdrawn ? "withdrawn" : "none",
      entries: [],
      primaryEntries: [],
      otherEntries: [],
      hasSplitNotice: false,
    };
  }

  const evaluated = publicPositiveClaims.map((claim) => {
    const { agreeWeight, disagreeWeight } = signalWeights(claim.signals);
    const verification = claim.authorityRevoked === true
      ? { matched: false, validEmailExpiry: null, expiredEmailExpiry: null }
      : matchingVerificationForClaim(claim, nowMs);
    const authorityValidTo = claim.authorityValidTo ?? null;
    const claimExpired = claim.validTo !== null && Date.parse(claim.validTo) <= nowMs;
    const authorityExpired = authorityValidTo !== null && Date.parse(authorityValidTo) <= nowMs;
    const emailExpired = verification.matched && verification.validEmailExpiry === null && verification.expiredEmailExpiry !== null;
    const expiresAt = earliestExpiryIso([
      authorityValidTo,
      claim.validTo,
      verification.validEmailExpiry ?? verification.expiredEmailExpiry,
    ]);
    const expired = claimExpired || authorityExpired || emailExpired;
    const verified = !expired && verification.matched;
    const status: PlaceRoleDisplayEntry["status"] = expired ? "expired" : verified ? "verified" : "offered";
    const splitTrigger =
      (status === "verified" && disagreeWeight >= DISAGREE_SPLIT_THRESHOLD)
      || (status !== "expired" && claim.disputeStatus === "open");
    const entry: PlaceRoleDisplayEntry = {
      claimId: claim.claimId,
      role: claim.role,
      orgLabel: claim.orgLabel,
      status,
      placement: "primary",
      validFrom: claim.validFrom,
      scopeKey: claim.scopeKey ?? null,
      expiresAt,
      showContactLink: status === "verified" && Boolean(claim.contactUrl),
      isDimmed: status === "expired",
      agreeWeight,
      disagreeWeight,
    };
    return { entry, splitTrigger };
  });

  const active = evaluated.filter((e) => e.entry.status !== "expired");

  if (active.length === 0) {
    const expiredEntries = evaluated.map((e) => ({ ...e.entry, placement: "primary" as const }));
    return {
      state: "expired",
      entries: expiredEntries,
      primaryEntries: expiredEntries,
      otherEntries: [],
      hasSplitNotice: false,
    };
  }

  const activeEntries = active.map((e) => e.entry);
  const hasSplit = active.some((e) => e.splitTrigger) || hasVerifiedStewardScopeConflict(activeEntries);

  if (hasSplit) {
    const verifiedFirst = activeEntries
      .filter((e) => e.status === "verified")
      .sort(compareByVotes)
      .map((e) => ({ ...e, placement: "primary" as const }));
    const offeredAfter = activeEntries
      .filter((e) => e.status !== "verified")
      .sort(compareByVotes)
      .map((e) => ({ ...e, placement: "primary" as const }));
    const combined = [...verifiedFirst, ...offeredAfter];
    return {
      state: "split",
      entries: combined,
      primaryEntries: combined,
      otherEntries: [],
      hasSplitNotice: true,
    };
  }

  if (activeEntries.length > 1) {
    const primaryEntries = activeEntries
      .filter((e) => e.status === "verified")
      .sort(compareByVotes)
      .map((e) => ({ ...e, placement: "primary" as const }));
    const otherEntries = activeEntries
      .filter((e) => e.status !== "verified")
      .sort(compareByVotes)
      .map((e) => ({ ...e, placement: "other" as const }));
    return {
      state: "multiple",
      entries: [...primaryEntries, ...otherEntries],
      primaryEntries,
      otherEntries,
      hasSplitNotice: false,
    };
  }

  const single: PlaceRoleDisplayEntry = { ...activeEntries[0]!, placement: "primary" };
  return {
    state: single.status === "verified" ? "verified" : "offered",
    entries: [single],
    primaryEntries: [single],
    otherEntries: [],
    hasSplitNotice: false,
  };
}
