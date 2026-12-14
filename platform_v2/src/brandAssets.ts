import { normalizeExplicitPublicOrigin, PRODUCTION_PUBLIC_ORIGIN, STAGING_PUBLIC_ORIGIN } from "./services/trustedPublicOrigin.js";

const OGP_DEFAULT_PATH = "/assets/brand/zukan-ogp-default-v2.png";
const PUBLIC_ASSET_ORIGIN_BY_TARGET_ENV = {
  production: PRODUCTION_PUBLIC_ORIGIN,
  staging: STAGING_PUBLIC_ORIGIN,
} as const;
const ALLOWED_PUBLIC_ASSET_ORIGINS: ReadonlySet<string> = new Set(Object.values(PUBLIC_ASSET_ORIGIN_BY_TARGET_ENV));

export function resolveZukanPublicAssetOrigin(
  configuredOrigin: string | undefined = process.env.ZUKAN_PUBLIC_ASSET_ORIGIN,
  argv: readonly string[] = process.argv,
): string {
  const rawConfiguredOrigin = String(configuredOrigin ?? "").trim();
  if (rawConfiguredOrigin) {
    return normalizeExplicitPublicOrigin(rawConfiguredOrigin);
  }

  const targetEnvIndex = argv.lastIndexOf("--target-env");
  const targetEnv = targetEnvIndex >= 0 ? argv[targetEnvIndex + 1] : undefined;
  return targetEnv === "staging" || targetEnv === "production"
    ? PUBLIC_ASSET_ORIGIN_BY_TARGET_ENV[targetEnv]
    : "";
}

export function zukanOgpDefaultAssetUrl(
  publicAssetOrigin: string | undefined = resolveZukanPublicAssetOrigin(),
): string {
  const normalizedOrigin = String(publicAssetOrigin ?? "").trim().replace(/\/+$/, "");
  const canonicalOrigin = normalizeExplicitPublicOrigin(normalizedOrigin);
  return ALLOWED_PUBLIC_ASSET_ORIGINS.has(canonicalOrigin)
    ? `${canonicalOrigin}${OGP_DEFAULT_PATH}`
    : OGP_DEFAULT_PATH;
}

export const BRAND_ASSETS = {
  mark192: "/assets/brand/zukan-app-icon-192-v2.png",
  mark512: "/assets/brand/zukan-app-icon-512-v2.png",
  mark192Maskable: "/assets/brand/zukan-app-icon-192-maskable-v2.png",
  mark512Maskable: "/assets/brand/zukan-app-icon-512-maskable-v2.png",
  appleTouchIcon: "/assets/brand/zukan-apple-touch-icon-v2.png",
  favicon32: "/assets/brand/zukan-favicon-32-v2.png",
  wordmarkBlack: "/assets/brand/zukan-wordmark-v2.svg",
  mark: "/assets/brand/zukan-symbol-v2.svg",
  lockupEn: "/assets/brand/zukan-lockup-en-v2.svg",
  get ogpDefault(): string {
    return zukanOgpDefaultAssetUrl();
  },
} as const;
