import { createHash, createHmac } from "node:crypto";
import { execFileSync, spawn } from "node:child_process";
import { mkdir, mkdtemp, open, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import { compactMaterializedCapture } from "./compact-materialized-capture.mjs";
import {
  listPublicSiteMapLocalizableBasePaths,
  listPublicSiteMapMaterializationPaths,
  listSitemapStaticMaterializationPaths,
} from "../../src/services/originalUiMaterializationRoutes.ts";
import { listLearnMaterializationPaths } from "../../src/learn/materialization.ts";
import { listInvasiveSpeciesMaterializationPaths } from "../../src/services/invasiveSpeciesMaterialization.ts";
import {
  gatewayPutSha256,
  selectMaterializationItems,
  stableHtmlSha256,
  validateMaterializationImpactReceipt,
} from "./release_fast_path_materialization.mjs";
import {
  noPointerEvidenceSchema,
  runDirectR2Sync,
  runPointerOnly,
  runPool,
} from "./materialize-direct-r2-reuse.mjs";
import { selectCoreMaterializationPaths } from "./materialization-target-selection.mjs";
import { mapExplorerBootBundle, mapExplorerDeferredBundle, mapExplorerDeferredStylesAsset } from "../../src/ui/mapExplorer.ts";
import {
  MAP_GLYPH_SUBSET_ASSET_LIST,
  MAP_STATIC_BASEMAP_ASSET,
  MAPLIBRE_SELF_HOSTED_CSS,
  MAPLIBRE_SELF_HOSTED_JS,
} from "../../src/ui/mapExplorerAssets.ts";
import { globalRecordEntryAsset } from "../../src/ui/siteShell.ts";
import { placeYearBandAsset } from "../../src/ui/placeYearBandScript.ts";
import { recordPageScriptAsset } from "../src/recordPageScriptAsset.ts";
import { configureGuideSpotLocationPolicyD1 } from "../../src/services/guideSpotLocationPolicy.ts";
import { parseJsonc } from "./read-jsonc.mjs";

const productionApproval = "APPROVE_IKIMON_CF_PRODUCTION_WORKER_DEPLOY";
const stagingApproval = "APPROVE_IKIMON_CF_STAGING_WORKER_DEPLOY";
const productionBucket = "ikimon-prod-media";
const stagingBucket = "ikimon-shadow-media";
const stagingPointerKey = "original-ui/current/staging.json";
const materializeManifestSchemaVersion = "original-ui-materialize/v1";
const uploadCacheControl = "no-store";
const allowedArgs = new Set([
  "--execute",
  "--approval",
  "--target-env",
  "--scope",
  "--path",
  "--bucket",
  "--output",
  "--concurrency",
  "--skip-if-unchanged",
  "--manifest-key",
  "--phase-result",
  "--impact-receipt",
  "--direct-staging-r2",
  "--direct-production-r2",
  "--no-pointer",
  "--pointer-only",
  "--from-evidence"
]);
const args = new Map();
const explicitPaths = [];

for (let index = 2; index < process.argv.length; index += 1) {
  const key = process.argv[index];
  const value = process.argv[index + 1];
  if (!key.startsWith("--")) {
    throw new Error(`Unexpected argument: ${key}`);
  }
  if (!allowedArgs.has(key)) {
    throw new Error(`Unknown materialize argument: ${key}`);
  }
  const resolvedValue = value && !value.startsWith("--") ? value : "true";
  if (key === "--path") {
    explicitPaths.push(normalizePublicPath(resolvedValue));
  } else {
    args.set(key, resolvedValue);
  }
  if (value && !value.startsWith("--")) index += 1;
}

const runStartedAt = Date.now();
const spawnLog = [];
const execute = args.get("--execute") === "true";
const approval = args.get("--approval") ?? process.env.IKIMON_CF_PRODUCTION_DEPLOY_APPROVAL ?? "";
const targetEnv = args.get("--target-env") ?? "production";
const canonicalOrigin = targetEnv === "staging" ? "https://staging.zukan.earth" : "https://zukan.earth";
const canonicalAuditOrigins = targetEnv === "staging"
  ? [canonicalOrigin, "https://zukan.earth"]
  : [canonicalOrigin];
const canonicalHost = new URL(canonicalOrigin).hostname;
const canonicalRenderHeaders = {
  accept: "*/*",
  "cache-control": "no-store",
  host: canonicalHost,
  "x-forwarded-host": canonicalHost,
  "x-forwarded-proto": "https"
};
const scope = args.get("--scope") ?? "core";
const bucket = args.get("--bucket") ?? (targetEnv === "staging" ? stagingBucket : productionBucket);
const outputPath = args.get("--output") ?? "";
const emitPhaseResult = args.get("--phase-result") === "true";
const concurrency = clampInteger(Number(args.get("--concurrency") ?? "4"), 1, 16);
const skipIfUnchanged = args.get("--skip-if-unchanged") === "true";
const impactReceiptPath = args.get("--impact-receipt") ?? "";
const directStagingR2 = args.get("--direct-staging-r2") === "true";
const directProductionR2 = args.get("--direct-production-r2") === "true";
const directR2 = directStagingR2 || directProductionR2;
const noPointer = args.get("--no-pointer") === "true";
const pointerOnly = args.get("--pointer-only") === "true";
const fromEvidencePath = args.get("--from-evidence") ?? "";
if ((noPointer || pointerOnly) && !directR2) throw new Error("--no-pointer and --pointer-only require a direct R2 transport.");
if (noPointer && pointerOnly) throw new Error("--no-pointer and --pointer-only are mutually exclusive.");
if (pointerOnly && !fromEvidencePath) throw new Error("--pointer-only requires --from-evidence <file>.");
if (fromEvidencePath && !pointerOnly) throw new Error("--from-evidence requires --pointer-only.");
const checkpointInterval = 25;
const materializationJobId = String(process.env.IKIMON_OPS_JOB_ID || "");
const materializationSourceSha = String(process.env.IKIMON_EXPECTED_GIT_SHA || "");
const materializationSecret = targetEnv === "production"
  ? String(process.env.IKIMON_PRODUCTION_MATERIALIZATION_JOB_SECRET || "")
  : String(process.env.IKIMON_STAGING_MATERIALIZATION_JOB_SECRET || process.env.IKIMON_AUTOMATION_PUSH_SECRET || "");
delete process.env.IKIMON_PRODUCTION_MATERIALIZATION_JOB_SECRET;
delete process.env.IKIMON_STAGING_MATERIALIZATION_JOB_SECRET;
delete process.env.IKIMON_AUTOMATION_PUSH_SECRET;
const guidePolicyD1ReadToken = String(process.env.IKIMON_GUIDE_POLICY_D1_READ_TOKEN || "").trim();
delete process.env.IKIMON_GUIDE_POLICY_D1_READ_TOKEN;
const guidePolicyD1AccountId = String(process.env.CLOUDFLARE_ACCOUNT_ID || "").trim();
const materializationGatewayUrl = resolveMaterializationGatewayUrl();

if (!["production", "staging"].includes(targetEnv)) {
  throw new Error("--target-env must be one of: production, staging.");
}

if (targetEnv === "production" && bucket !== productionBucket) {
  throw new Error(`Production materialization must target ${productionBucket}.`);
}

if (targetEnv === "staging" && bucket === productionBucket) {
  throw new Error("Staging materialization must not target the production R2 bucket.");
}

const manifestKey = normalizeR2ObjectKey(
  args.get("--manifest-key") ?? `original-ui/materialize-manifest/${targetEnv}/${scope}.json`
);

if (execute && targetEnv === "production" && approval !== productionApproval) {
  throw new Error(`Refusing production R2 materialization. Pass --approval ${productionApproval} or set IKIMON_CF_PRODUCTION_DEPLOY_APPROVAL.`);
}

if (execute && targetEnv === "production" && !/^[a-f0-9]{40}$/u.test(materializationSourceSha)) {
  throw new Error("production_materialization_source_sha_invalid");
}

if (execute && targetEnv === "staging" && approval !== stagingApproval) {
  throw new Error(`Refusing staging R2 materialization. Pass --approval ${stagingApproval}.`);
}
if (execute && targetEnv === "staging" && !/^[a-f0-9]{40}$/u.test(materializationSourceSha)) {
  throw new Error("staging_materialization_source_sha_invalid");
}
if (directStagingR2 && (targetEnv !== "staging" || bucket !== stagingBucket)) {
  throw new Error("--direct-staging-r2 is restricted to the fixed staging bucket.");
}
if (directProductionR2 && (targetEnv !== "production" || bucket !== productionBucket)) {
  throw new Error("--direct-production-r2 is restricted to the fixed production bucket.");
}
if (directStagingR2 && directProductionR2) {
  throw new Error("Only one direct R2 transport may be selected.");
}

let impactReceipt = null;
if (impactReceiptPath) {
  if (!isAbsolute(impactReceiptPath)) throw new Error("--impact-receipt must be an absolute path.");
  try {
    impactReceipt = JSON.parse(await readFile(impactReceiptPath, "utf8"));
  } catch {
    throw new Error("impact_receipt_invalid_json");
  }
  const receiptErrors = validateMaterializationImpactReceipt(impactReceipt, {
    sourceSha: materializationSourceSha,
    targetEnv,
  });
  if (receiptErrors.length > 0) throw new Error(`impact_receipt_invalid:${receiptErrors.join(",")}`);
}

const scriptDir = fileURLToPath(new URL(".", import.meta.url));
const repoRoot = fileURLToPath(new URL("../../..", import.meta.url));
const workerSourcePath = join(scriptDir, "..", "src", "index.ts");
if (execute && directR2) {
  const currentHead = execFileSync("git", ["-C", repoRoot, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();
  if (!/^[a-f0-9]{40}$/u.test(materializationSourceSha) || materializationSourceSha !== currentHead) {
    throw new Error(targetEnv === "production"
      ? "direct_production_materialization_exact_sha_mismatch"
      : "direct_staging_materialization_exact_sha_mismatch");
  }
}
const events = [];
const gatewayMaxAttempts = 5;

process.env.LEGACY_PUBLIC_ROOT ||= join(repoRoot, "upload_package", "public_html");

const pointerKey = targetEnv === "production" ? "original-ui/current/production.json" : stagingPointerKey;

if (pointerOnly) {
  const evidence = JSON.parse(await readFile(fromEvidencePath, "utf8"));
  const pointerDir = await mkdtemp(join(tmpdir(), "ikimon-pointer-only-"));
  try {
    const pointerResult = await runPointerOnly({
      evidence, targetEnv, pointerKey, sourceSha: materializationSourceSha, execute, io: wranglerIo(bucket, pointerDir),
    });
    console.log(JSON.stringify({ ok: true, mode: execute ? "execute" : "dry-run", bucket, targetEnv, ...pointerResult }, null, 2));
  } finally {
    await rm(pointerDir, { recursive: true, force: true });
  }
  process.exit(0);
}

const stagingOnlyAdminPreviewPaths = [];
const corePaths = await readWorkerStringArray("ORIGINAL_UI_HTML_CORE_PATHS");
const queryVariantPaths = await readWorkerStringArray("ORIGINAL_UI_HTML_QUERY_VARIANT_PATHS");
const stagingQaSmokePaths = await readWorkerStringArray("ORIGINAL_UI_HTML_STAGING_QA_SMOKE_PATHS");
const siteMapPublicMaterializationPaths = listPublicSiteMapMaterializationPaths();
const siteMapPublicLocalizableBasePaths = listPublicSiteMapLocalizableBasePaths();
const localizedRenderPaths = new Set([
  ...await readWorkerStringArray("ORIGINAL_UI_HTML_LOCALIZABLE_PATHS"),
  ...siteMapPublicLocalizableBasePaths,
]);

// Served by the Worker allowlist FACE_PRIVACY_STATIC_ASSET_PATHS (src/publicMediaRepair.ts).
const faceDetectorStaticAssetPaths = [
  "/assets/face-privacy/blaze_face_short_range.tflite",
  "/assets/face-privacy/mediapipe/vision_bundle.mjs",
  "/assets/face-privacy/mediapipe/wasm/vision_wasm_internal.js",
  "/assets/face-privacy/mediapipe/wasm/vision_wasm_internal.wasm",
  "/assets/face-privacy/mediapipe/wasm/vision_wasm_module_internal.js",
  "/assets/face-privacy/mediapipe/wasm/vision_wasm_module_internal.wasm",
  "/assets/face-privacy/mediapipe/wasm/vision_wasm_nosimd_internal.js",
  "/assets/face-privacy/mediapipe/wasm/vision_wasm_nosimd_internal.wasm"
];

const staticAssetPaths = [
  ...faceDetectorStaticAssetPaths,
  "/offline.html",
  "/robots.txt",
  "/sitemap.xml",
  "/llms.txt",
  "/llms-full.txt",
  "/favicon.ico",
  "/manifest.webmanifest",
  "/app-sw.js",
  "/assets/brand/app-icon-192.png",
  "/assets/brand/app-icon-192-maskable.png",
  "/assets/brand/app-icon-512.png",
  "/assets/brand/app-icon-512-maskable.png",
  "/assets/brand/apple-touch-icon.png",
  "/assets/brand/favicon-32.png",
  "/assets/brand/ikimon-lockup-black.png",
  "/assets/brand/ikimon-ogp-default.png",
  "/assets/brand/ikimon-wordmark-black.png",
  "/assets/brand/zukan-app-icon-192.png",
  "/assets/brand/zukan-app-icon-192-maskable.png",
  "/assets/brand/zukan-app-icon-512.png",
  "/assets/brand/zukan-app-icon-512-maskable.png",
  "/assets/brand/zukan-app-icon.svg",
  "/assets/brand/zukan-app-icon-maskable.svg",
  "/assets/brand/zukan-apple-touch-icon.png",
  "/assets/brand/zukan-favicon-32.png",
  "/assets/brand/zukan-lockup-en.svg",
  "/assets/brand/zukan-symbol.svg",
  "/assets/brand/zukan-wordmark.svg",
  "/assets/brand/zukan-ogp-default.png",
  "/assets/brand/zukan-app-icon-192-v2.png",
  "/assets/brand/zukan-app-icon-192-maskable-v2.png",
  "/assets/brand/zukan-app-icon-512-v2.png",
  "/assets/brand/zukan-app-icon-512-maskable-v2.png",
  "/assets/brand/zukan-app-icon-v2.svg",
  "/assets/brand/zukan-app-icon-maskable-v2.svg",
  "/assets/brand/zukan-apple-touch-icon-v2.png",
  "/assets/brand/zukan-favicon-32-v2.png",
  "/assets/brand/zukan-lockup-en-v2.svg",
  "/assets/brand/zukan-symbol-v2.svg",
  "/assets/brand/zukan-wordmark-v2.svg",
  "/assets/brand/zukan-ogp-default-v2.png",
  "/assets/event-discovery/ryuyo-hero.webp",
  "/assets/event-discovery/ryuyo-discovery.webp",
  "/assets/event-discovery/ryuyo-memories.webp",
  "/assets/biosecurity/photo-watch.webp",
  "/assets/data/food/hamamatsu-restaurant-menu-20261210.csv",
  "/assets/data/food/hamamatsu-restaurant-menu-20261210.json",
  "/assets/data/food/hamamatsu-restaurant-districts-20261210.csv",
  "/assets/people/yamaki-face-v1.jpg",
  "/assets/people/yamaki-qr-v1.png",
  "/assets/people/verify-u4-face-v1.jpg",
  "/assets/people/verify-u4-qr-v1.png",
  "/assets/img/landing/home-community-hero.webp",
  "/assets/img/landing/home-school-learning.webp",
  "/assets/img/landing/home-community-event.webp",
  "/assets/img/landing/home-work-culture.webp",
  "/assets/img/landing/home-daily-place.webp",
  "/assets/img/landing/zukan-empty-illustration.webp",
  "/assets/img/landing/zukan-guest-v2-record.webp",
  "/assets/img/landing/zukan-guest-v2-place.webp",
  "/assets/img/landing/zukan-guest-v2-map.webp",
  "/assets/img/landing/zukan-guest-v2-pond.webp",
  "/assets/img/landing/zukan-guest-v2-heron.webp",
  "/assets/img/invasive/invasive-aquatic-plant-thumb.webp",
  "/assets/img/invasive/invasive-aquatic-plant.png",
  "/assets/img/invasive/invasive-bird-thumb.webp",
  "/assets/img/invasive/invasive-bird.png",
  "/assets/img/invasive/invasive-category-sprite.png",
  "/assets/img/invasive/invasive-fish-thumb.webp",
  "/assets/img/invasive/invasive-fish.png",
  "/assets/img/invasive/invasive-insect-thumb.webp",
  "/assets/img/invasive/invasive-insect.png",
  "/assets/img/invasive/invasive-mammal-thumb.webp",
  "/assets/img/invasive/invasive-mammal.png",
  "/assets/img/invasive/invasive-plant-thumb.webp",
  "/assets/img/invasive/invasive-plant.png",
  "/assets/img/invasive/invasive-reptile-thumb.webp",
  "/assets/img/invasive/invasive-reptile.png",
  "/assets/img/invasive/invasive-spider-thumb.webp",
  "/assets/img/invasive/invasive-spider.png",
  mapExplorerBootBundle().path,
  mapExplorerDeferredBundle().path,
  mapExplorerDeferredStylesAsset().path,
  globalRecordEntryAsset().path,
  placeYearBandAsset().path,
  recordPageScriptAsset().path,
  MAPLIBRE_SELF_HOSTED_JS.path,
  MAPLIBRE_SELF_HOSTED_CSS.path,
  ...MAP_GLYPH_SUBSET_ASSET_LIST.map((asset) => asset.path),
  MAP_STATIC_BASEMAP_ASSET.path,
];

function normalizePublicPath(value) {
  const path = String(value || "").trim();
  if (!path || path.includes("\\")) {
    throw new Error(`Unsafe public path: ${value}`);
  }
  const prefixed = path.startsWith("/") ? path : `/${path}`;
  const parsed = new URL(prefixed, "https://ikimon-materialize.local");
  if (parsed.hash || parsed.pathname.includes("..")) {
    throw new Error(`Unsafe public path: ${value}`);
  }
  return `${parsed.pathname}${parsed.search}`;
}

function publicPathUrl(publicPath) {
  return new URL(publicPath, "https://ikimon-materialize.local");
}

function renderUrlForPath(publicPath) {
  const parsed = publicPathUrl(publicPath);
  const pathname = parsed.pathname;
  if (pathname === "/home") {
    return `/${parsed.search}`;
  }
  const localizedMatch = pathname.match(/^\/(ja|en|es|pt-br)(\/.*)?$/);
  if (localizedMatch) {
    const segment = localizedMatch[1];
    const rest = localizedMatch[2] || "/";
    const lang = segment === "pt-br" ? "pt-BR" : segment;
    if (rest === "/home") {
      const params = new URLSearchParams(parsed.searchParams);
      params.set("lang", lang);
      return `/?${params.toString()}`;
    }
    if (localizedRenderPaths.has(rest)) {
      const params = new URLSearchParams(parsed.searchParams);
      params.set("lang", lang);
      return `${rest}?${params.toString()}`;
    }
  }
  switch (pathname) {
    case "/ja":
    case "/ja/":
      return "/?lang=ja";
    case "/en":
    case "/en/":
      return "/?lang=en";
    case "/es":
    case "/es/":
      return "/?lang=es";
    case "/pt-br":
    case "/pt-br/":
      return "/?lang=pt-BR";
    default:
      return `${pathname}${parsed.search}`;
  }
}

function originalUiHtmlKey(pathname) {
  const cleanPath = pathname === "/" ? "root" : pathname.replace(/^\/+/, "").replace(/\/+$/, "");
  return `original-ui/html/${cleanPath}.html`;
}

function originalUiHtmlVariantKey(pathname, variant) {
  const cleanPath = pathname === "/" ? "root" : pathname.replace(/^\/+/, "").replace(/\/+$/, "");
  return `original-ui/html/${cleanPath}.${variant}.html`;
}

function originalUiHtmlQueryVariant(publicPath) {
  const parsed = publicPathUrl(publicPath);
  if (!/^(?:\/(?:ja|en|es|pt-br))?\/records$/.test(parsed.pathname)) return null;
  const view = parsed.searchParams.get("view");
  if (view === "identification_summary") return "view-identification-summary";
  if (view === "needs_id") return "view-needs-id";
  return null;
}

function originalUiHtmlKeyForPublicPath(publicPath) {
  const parsed = publicPathUrl(publicPath);
  const variant = originalUiHtmlQueryVariant(publicPath);
  return variant ? originalUiHtmlVariantKey(parsed.pathname, variant) : originalUiHtmlKey(parsed.pathname);
}

function originalUiStaticKey(pathname) {
  return `original-ui/static/${pathname.replace(/^\/+/, "")}`;
}

function normalizeR2ObjectKey(value) {
  const key = String(value || "").trim().replace(/^\/+/, "");
  if (!key || key.includes("\\") || key.split("/").includes("..")) {
    throw new Error(`Unsafe R2 object key: ${value}`);
  }
  return key;
}

function staticContentType(pathname) {
  if (pathname.endsWith(".html")) return "text/html";
  if (pathname.endsWith(".txt")) return "text/plain";
  if (pathname.endsWith(".js") || pathname.endsWith(".mjs")) return "application/javascript";
  if (pathname.endsWith(".wasm")) return "application/wasm";
  if (pathname.endsWith(".css")) return "text/css";
  if (pathname.endsWith(".xml")) return "application/xml";
  if (pathname.endsWith(".json")) return "application/json";
  if (pathname.endsWith(".webmanifest")) return "application/manifest+json";
  if (pathname.endsWith(".ico")) return "image/x-icon";
  if (pathname.endsWith(".jpg") || pathname.endsWith(".jpeg")) return "image/jpeg";
  if (pathname.endsWith(".png")) return "image/png";
  if (pathname.endsWith(".webp")) return "image/webp";
  if (pathname.endsWith(".svg")) return "image/svg+xml";
  if (pathname.endsWith(".pbf")) return "application/x-protobuf";
  return "application/octet-stream";
}

function materializationGatewayContentType(contentType) {
  // The shared materialization gateway accepts generic XML / octet-stream but not
  // SVG or protobuf media types. R2 responses restore those from trusted pathnames.
  if (contentType === "application/x-protobuf") return "application/octet-stream";
  return contentType === "image/svg+xml" ? "application/xml" : contentType;
}

async function renderLlmsFull(app) {
  const sections = [
    ["LLM index", "/llms.txt"],
    ["Guide", "/llms/guide.md"],
    ["FAQ", "/llms/faq.md"],
    ["Researcher", "/llms/researcher.md"],
    ["Terms", "/llms/terms.md"]
  ];
  const renderedSections = [];
  for (const [title, pathname] of sections) {
    const response = await app.inject({ method: "GET", url: pathname, headers: canonicalRenderHeaders });
    if (response.statusCode < 200 || response.statusCode >= 300) {
      throw new Error(`Failed to render ${pathname} for /llms-full.txt: ${response.statusCode}`);
    }
    renderedSections.push(`# ${title}\n\n${response.body.trim()}`);
  }
  const body = `${renderedSections.join("\n\n---\n\n")}\n`;
  return {
    statusCode: 200,
    headers: { "content-type": "text/plain; charset=utf-8" },
    body,
    rawPayload: Buffer.from(body, "utf8")
  };
}

async function renderStaticAsset(app, pathname) {
  if (pathname === "/llms-full.txt") return renderLlmsFull(app);
  if (pathname === recordPageScriptAsset().path) return { statusCode: 200, headers: { "content-type": recordPageScriptAsset().contentType }, rawPayload: recordPageScriptAsset().content };
  if (faceDetectorStaticAssetPaths.includes(pathname)) {
    // Byte-exact copies of the committed MediaPipe face detector files.
    const rawPayload = await readFile(join(repoRoot, "upload_package", "public_html", pathname.slice(1)));
    return { statusCode: 200, headers: { "content-type": staticContentType(pathname) }, rawPayload };
  }
  if ([
    "/assets/event-discovery/ryuyo-hero.webp",
    "/assets/event-discovery/ryuyo-discovery.webp",
    "/assets/event-discovery/ryuyo-memories.webp",
    "/assets/biosecurity/photo-watch.webp"
  ].includes(pathname)) {
    const rawPayload = await readFile(join(repoRoot, "platform_v2", "public", pathname.slice(1)));
    return { statusCode: 200, headers: { "content-type": "image/webp" }, rawPayload };
  }
  return app.inject({
    method: "GET",
    url: pathname,
    headers: canonicalRenderHeaders
  });
}

function auditCanonicalStaticOrigin(pathname, payload) {
  if (!["/sitemap.xml", "/robots.txt", "/llms.txt", "/llms-full.txt"].includes(pathname)) return;
  const text = Buffer.isBuffer(payload) ? payload.toString("utf8") : String(payload);
  if (!canonicalAuditOrigins.some((origin) => text.includes(origin))
      || /https?:\/\/(?:localhost|127\.0\.0\.1|ikimon-materialize\.local)(?::\d+)?/i.test(text)) {
    throw new Error(`canonical_static_origin_mismatch:${pathname}`);
  }
}

async function readWorkerStringArray(constName) {
  const source = await readFile(workerSourcePath, "utf8");
  const escapedName = constName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = source.match(new RegExp(`const\\s+${escapedName}\\s*=\\s*\\[\\s*([\\s\\S]*?)\\s*\\]\\s*as const;`));
  if (!match) {
    throw new Error(`Could not find ${constName} in Worker source.`);
  }
  const paths = [];
  for (const pathMatch of match[1].matchAll(/"([^"]+)"/g)) {
    paths.push(normalizePublicPath(pathMatch[1]));
  }
  return [...new Set(paths)];
}

async function readAllOriginalUiStaticPaths() {
  const source = await readFile(workerSourcePath, "utf8");
  const match = source.match(/const ORIGINAL_UI_HTML_STATIC_PATHS = new Set\(\[\s*([\s\S]*?)\s*\]\);/);
  if (!match) {
    throw new Error("Could not find ORIGINAL_UI_HTML_STATIC_PATHS in Worker source.");
  }
  const paths = [];
  if (match[1].includes("...ORIGINAL_UI_HTML_CORE_PATHS")) {
    paths.push(...await readWorkerStringArray("ORIGINAL_UI_HTML_CORE_PATHS"));
  }
  paths.push(...await readWorkerStringArray("ORIGINAL_UI_HTML_QUERY_VARIANT_PATHS"));
  if (match[1].includes("...ORIGINAL_UI_HTML_STAGING_QA_SMOKE_PATHS")) {
    paths.push(...await readWorkerStringArray("ORIGINAL_UI_HTML_STAGING_QA_SMOKE_PATHS"));
  }
  for (const pathMatch of match[1].matchAll(/"([^"]+)"/g)) {
    paths.push(normalizePublicPath(pathMatch[1]));
  }
  return [...new Set(paths)].sort();
}

async function resolveTargetPaths() {
  if (explicitPaths.length > 0) return [...new Set(explicitPaths)];
  if (scope === "core") {
    return selectCoreMaterializationPaths({
      corePaths,
      queryVariantPaths,
      learnPaths: listLearnMaterializationPaths(),
      invasiveSpeciesPaths: listInvasiveSpeciesMaterializationPaths(),
      sitemapStaticPaths: listSitemapStaticMaterializationPaths(),
      stagingOnlyPaths: targetEnv === "staging" ? stagingOnlyAdminPreviewPaths : [],
    });
  }
  if (scope === "staging-qa") {
    if (targetEnv !== "staging") {
      throw new Error("--scope staging-qa is only supported with --target-env staging.");
    }
    return [...new Set([
      ...corePaths,
      ...queryVariantPaths,
      ...stagingOnlyAdminPreviewPaths,
      ...stagingQaSmokePaths,
      ...siteMapPublicMaterializationPaths,
    ])];
  }
  if (scope === "all") {
    return [...new Set([
      ...await readAllOriginalUiStaticPaths(),
      ...siteMapPublicMaterializationPaths,
    ])];
  }
  throw new Error(`Unsupported materialize scope: ${scope}`);
}

function clampInteger(value, min, max) {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, Math.trunc(value)));
}

function sleep(ms) {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function sha256(payload) {
  return createHash("sha256").update(payload).digest("hex");
}

function validateStagingPointerSnapshot(snapshot) {
  if (!snapshot || snapshot.bucket !== stagingBucket || snapshot.key !== stagingPointerKey
      || !/^[a-f0-9]{32}$/u.test(String(snapshot.account_id ?? ""))
      || typeof snapshot.exists !== "boolean") {
    throw new Error("staging_pointer_snapshot_binding_invalid");
  }
  if (!snapshot.exists) {
    if (snapshot.body_base64 !== null || snapshot.sha256 !== null) {
      throw new Error("staging_pointer_absence_snapshot_invalid");
    }
    return { accountId: snapshot.account_id, exists: false, bytesBase64: null, sha256: null };
  }
  if (typeof snapshot.body_base64 !== "string" || !/^[a-f0-9]{64}$/u.test(String(snapshot.sha256 ?? ""))) {
    throw new Error("staging_pointer_bytes_snapshot_invalid");
  }
  const bytes = Buffer.from(snapshot.body_base64, "base64");
  if (bytes.toString("base64") !== snapshot.body_base64 || sha256(bytes) !== snapshot.sha256) {
    throw new Error("staging_pointer_snapshot_digest_mismatch");
  }
  return { accountId: snapshot.account_id, exists: true, bytesBase64: snapshot.body_base64, sha256: snapshot.sha256 };
}

async function persistPrewriteEvidence(path, evidence) {
  if (!path) throw new Error("staging_prewrite_evidence_path_required");
  const text = `${JSON.stringify(evidence, null, 2)}\n`;
  const handle = await open(path, "wx", 0o600);
  try {
    await handle.writeFile(text, "utf8");
    await handle.sync();
  } finally {
    await handle.close();
  }
  return sha256(text);
}

async function persistPostwriteEvidence(path, evidence) {
  const handle = await open(path, "wx", 0o600);
  try {
    await handle.writeFile(`${JSON.stringify(evidence, null, 2)}\n`, "utf8");
    await handle.sync();
  } finally {
    await handle.close();
  }
}

function validateStagingPointerReadback(readback, expected, bundleHash) {
  if (!readback || readback.account_id !== expected.accountId || readback.bucket !== stagingBucket
      || readback.key !== stagingPointerKey || readback.exists !== true
      || readback.manifest_hash !== bundleHash || !/^[a-f0-9]{64}$/u.test(String(readback.sha256 ?? ""))
      || typeof readback.body_base64 !== "string") {
    throw new Error("staging_pointer_postwrite_readback_invalid");
  }
  const bytes = Buffer.from(readback.body_base64, "base64");
  if (bytes.toString("base64") !== readback.body_base64 || sha256(bytes) !== readback.sha256) {
    throw new Error("staging_pointer_postwrite_digest_mismatch");
  }
  return { accountId: readback.account_id, bucket: readback.bucket, key: readback.key, exists: true, sha256: readback.sha256, manifestHash: readback.manifest_hash };
}

function resolveMaterializationGatewayUrl() {
  const explicit = String(process.env.IKIMON_R2_MATERIALIZATION_API_URL || "").trim();
  if (explicit) return explicit;
  const callback = String(process.env.IKIMON_AUTOMATION_CALLBACK_URL || "").trim();
  if (!callback) return "";
  const url = new URL(callback);
  url.pathname = "/ops-materialization";
  url.search = "";
  return url.toString();
}

async function gatewayRequest(payload) {
  if (!/^ops-[a-f0-9-]{16,80}$/u.test(materializationJobId)) throw new Error("IKIMON_OPS_JOB_ID is required for materialization.");
  if (!materializationSecret || !materializationGatewayUrl) throw new Error("Signed R2 materialization gateway is required.");
  const body = JSON.stringify({
    schema: "ikimon.r2-materialization/v1",
    job_id: materializationJobId,
    target_env: targetEnv,
    source_sha: materializationSourceSha,
    manifest_hash: bundleHash,
    ...payload
  });
  const signature = createHmac("sha256", materializationSecret).update(body).digest("hex");
  let lastError;
  for (let attempt = 1; attempt <= gatewayMaxAttempts; attempt += 1) {
    try {
      const response = await fetch(materializationGatewayUrl, {
        method: "POST",
        headers: { "content-type": "application/json", "x-ikimon-signature": signature },
        body
      });
      const result = await response.json().catch(() => ({}));
      if (response.ok) return result;
      const errorCode = String(result.error || "rejected");
      const error = new Error(`materialization_gateway_${response.status}_${errorCode}`);
      error.name = "MaterializationGatewayError";
      error.code = errorCode;
      error.status = response.status;
      error.kind = errorCode.endsWith("_cas_mismatch") ? "cas_mismatch" : "gateway_rejection";
      error.retryable = response.status === 429 || response.status >= 500;
      if (response.status !== 429 && response.status < 500) {
        throw error;
      }
      lastError = error;
    } catch (error) {
      lastError = error;
      if (error?.retryable === false) throw error;
      if (attempt >= gatewayMaxAttempts) break;
    }
    await sleep(Math.min(8_000, 500 * (2 ** (attempt - 1))));
  }
  throw lastError;
}

function validateStagingPrewriteResponse(response, expectedPointer) {
  const receipt = response?.receipt;
  if (response?.ok !== true
      || !/^[a-f0-9]{64}$/u.test(String(response?.receipt_sha256 ?? ""))
      || response.receipt_key !== `original-ui/prewrite/${materializationJobId}.json`
      || receipt?.run_id !== materializationJobId
      || receipt?.source_sha !== materializationSourceSha
      || receipt?.manifest_hash !== bundleHash
      || !receipt?.pointer
      || receipt.pointer.account_id !== expectedPointer.account_id
      || receipt.pointer.bucket !== expectedPointer.bucket
      || receipt.pointer.key !== expectedPointer.key
      || receipt.pointer.exists !== expectedPointer.exists
      || receipt.pointer.sha256 !== expectedPointer.sha256
      || receipt.pointer.body_base64 !== expectedPointer.body_base64) {
    throw new Error("staging_prewrite_receipt_invalid");
  }
  return { runId: receipt.run_id, receiptSha256: response.receipt_sha256 };
}

// Every wrangler spawn is recorded in spawnLog (args summary + wall ms) for the output JSON.
function runWranglerCli(commandArgs, summary) {
  const wranglerCliPath = join(scriptDir, "..", "node_modules", "wrangler", "bin", "wrangler.js");
  return new Promise((resolve, reject) => {
    const startedAt = Date.now();
    const child = spawn(process.execPath, [wranglerCliPath, ...commandArgs], {
      cwd: join(scriptDir, ".."), stdio: ["ignore", "pipe", "pipe"], windowsHide: true,
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => { stdout += chunk.toString(); });
    child.stderr.on("data", (chunk) => { stderr += chunk.toString(); });
    child.on("close", (exitCode) => {
      const ms = Date.now() - startedAt;
      spawnLog.push({ args: summary, ms, exitCode });
      if (exitCode === 0) return resolve({ exitCode, durationMs: ms });
      reject(new Error(`wrangler ${summary} failed: exit=${exitCode} ${(stderr || stdout).slice(0, 2000)}`));
    });
  });
}

function wranglerR2Put(bucketName, key, filePath, contentType) {
  const objectPath = `${bucketName}/${normalizeR2ObjectKey(key)}`;
  return runWranglerCli([
    "r2", "object", "put", objectPath, "--file", filePath, "--content-type", contentType,
    "--cache-control", uploadCacheControl, "--remote", "--force",
  ], `r2 object put ${key} ct=${contentType}`).then((result) => ({ key, ...result }));
}

function wranglerR2BulkPut(bucketName, listPath, contentType, concurrency, count) {
  return runWranglerCli([
    "r2", "bulk", "put", bucketName, "--filename", listPath, "--content-type", contentType,
    "--cache-control", uploadCacheControl, "--concurrency", String(concurrency), "--remote", "--force",
  ], `r2 bulk put n=${count} ct=${contentType} c=${concurrency}`);
}

function wranglerR2Get(bucketName, key, filePath) {
  const objectPath = `${bucketName}/${normalizeR2ObjectKey(key)}`;
  return runWranglerCli(["r2", "object", "get", objectPath, "--file", filePath, "--remote"],
    `r2 object get ${key}`).then(() => ({ key, exitCode: 0 }));
}

function normalizeManifestItem(item, fallbackVersionPrefix) {
  const key = String(item?.key ?? "").replace(/^original-ui\//u, "");
  const versionPrefix = String(item?.version_prefix ?? fallbackVersionPrefix);
  if (!key || !/^original-ui\/versions\/[a-f0-9]{64}$/u.test(versionPrefix)) return null;
  return {
    key,
    bytes: Number.isFinite(item?.bytes) ? item.bytes : undefined,
    sha256: String(item?.sha256 ?? "").toLowerCase(),
    identitySha256: String(item?.identitySha256 ?? item?.identity_sha256 ?? item?.sha256 ?? "").toLowerCase(),
    contentType: item?.contentType ?? item?.content_type ?? undefined,
    version_prefix: versionPrefix,
  };
}

async function readPriorMaterializationManifest(bucketName, prior, tempDirPath) {
  const versionPrefix = String(prior?.version_prefix ?? "");
  if (!/^original-ui\/versions\/[a-f0-9]{64}$/u.test(versionPrefix)) throw new Error("selective_prior_version_prefix_invalid");
  const path = join(tempDirPath, "prior-materialize-manifest.json");
  await wranglerR2Get(bucketName, `${versionPrefix}/manifest.json`, path);
  const payload = await readFile(path, "utf8");
  const expectedManifestSha256 = String(prior?.manifest_sha256 ?? "").toLowerCase();
  if (expectedManifestSha256 && sha256(payload) !== expectedManifestSha256) throw new Error("selective_prior_manifest_sha256_mismatch");
  let parsed;
  try { parsed = JSON.parse(payload); } catch { throw new Error("selective_prior_manifest_invalid_json"); }
  const items = Array.isArray(parsed?.items)
    ? parsed.items.map((item) => normalizeManifestItem(item, versionPrefix)).filter(Boolean)
    : [];
  if (items.length === 0) throw new Error("selective_prior_manifest_items_missing");
  if (parsed.bundleHash !== prior.bundle_hash || parsed.versionPrefix !== versionPrefix) throw new Error("selective_prior_manifest_provenance_mismatch");
  return { ...parsed, items, versionPrefix };
}

function buildSelectiveManifestItems(allItems, selectedItems, priorManifest, versionPrefix) {
  const currentByKey = new Map(allItems.map((item) => [item.key.replace(/^original-ui\//u, ""), item]));
  const selectedKeys = new Set(selectedItems.map((item) => item.key.replace(/^original-ui\//u, "")));
  const priorByKey = new Map(priorManifest.items.map((item) => [item.key, item]));
  for (const item of allItems) {
    const key = item.key.replace(/^original-ui\//u, "");
    if (selectedKeys.has(key)) continue;
    const prior = priorByKey.get(key);
    if (!prior || prior.identitySha256 !== item.identitySha256 || prior.bytes !== item.bytes) {
      throw new Error(`selective_input_closure_mismatch:${key}`);
    }
  }
  const merged = new Map(priorManifest.items.map((item) => [item.key, { ...item }]));
  for (const item of selectedItems) {
    const key = item.key.replace(/^original-ui\//u, "");
    merged.set(key, {
      key, bytes: item.bytes, sha256: item.sha256, identitySha256: item.identitySha256,
      contentType: item.contentType, version_prefix: versionPrefix,
    });
  }
  for (const [key] of currentByKey) {
    if (!merged.has(key)) throw new Error(`selective_prior_object_missing:${key}`);
    if (!selectedKeys.has(key)) merged.get(key).version_prefix = priorByKey.get(key).version_prefix;
  }
  return [...merged.values()].sort((a, b) => a.key.localeCompare(b.key));
}

function wranglerIo(bucketName, dirPath) {
  let bulkSeq = 0;
  return {
    put: (key, filePath, contentType) => wranglerR2Put(bucketName, key, filePath, contentType),
    bulkPut: async (entries, { contentType, concurrency: limit }) => {
      bulkSeq += 1;
      const listPath = join(dirPath, `bulk-${bulkSeq}.json`);
      await writeFile(listPath, JSON.stringify(entries.map((entry) => ({
        key: normalizeR2ObjectKey(entry.key), file: entry.filePath,
      }))), "utf8");
      await wranglerR2BulkPut(bucketName, listPath, contentType, limit, entries.length);
    },
    get: async (key, name) => {
      const filePath = join(dirPath, name);
      await wranglerR2Get(bucketName, key, filePath);
      return filePath;
    },
    readText: (filePath) => readFile(filePath, "utf8"),
    writeText: async (name, text) => {
      const filePath = join(dirPath, name);
      await writeFile(filePath, text, "utf8");
      return filePath;
    },
  };
}

async function directR2Sync(allItems, tempDirPath, bucketName, receipt = null) {
  const selection = selectMaterializationItems(allItems, receipt);
  return runDirectR2Sync({
    allItems,
    selection,
    selectiveManifestItems: selection.mode === "SELECTIVE_REBUILD"
      ? async () => buildSelectiveManifestItems(allItems, selection.items,
        await readPriorMaterializationManifest(bucketName, receipt.prior_artifact_provenance, tempDirPath),
        `original-ui/versions/${bundleHash}`)
      : null,
    skipIfUnchanged,
    targetEnv,
    scope,
    manifestKey,
    pointerKey,
    bundleHash,
    sourceSha: materializationSourceSha,
    concurrency,
    noPointer,
    io: wranglerIo(bucketName, tempDirPath),
    summary: uploadSummary,
  });
}

function buildBundleEntry(item) {
  return {
    pathname: item.pathname,
    key: item.key,
    bytes: item.bytes,
    sha256: item.sha256,
    contentType: item.contentType,
    cacheControl: uploadCacheControl
  };
}

function computeBundleHash(entries) {
  const canonical = {
    schemaVersion: materializeManifestSchemaVersion,
    targetEnv,
    scope,
    entries: [...entries].sort((a, b) => a.key.localeCompare(b.key))
  };
  return sha256(JSON.stringify(canonical));
}

function auditAnonymousHtmlShell(pathname, body) {
  if (!/^(?:\/(?:ja|en|es|pt-br))?\/community\/events\/new$/.test(pathname)) return;
  const lowerBody = body.toLowerCase();
  const forbiddenPatterns = [
    "csrf",
    "ikimon_v2_session",
    "set-cookie",
    "data-user-id",
    "current_user",
    "vieweruserid"
  ];
  const matched = forbiddenPatterns.find((pattern) => lowerBody.includes(pattern));
  if (matched) {
    throw new Error(`Refusing to materialize ${pathname}: anonymous event shell contains ${matched}.`);
  }
}

async function writeProductionPhaseResult(manifestUpload) {
  if (!emitPhaseResult) return;
  if (!execute || targetEnv !== "production") throw new Error("production_materialization_phase_result_requires_execute");
  const manifestHash = String(manifestUpload?.sha256 || bundleHash);
  if (!/^[a-f0-9]{64}$/u.test(bundleHash) || !/^[a-f0-9]{64}$/u.test(manifestHash)) {
    throw new Error("production_materialization_release_identity_invalid");
  }
  const phaseResult = {
    schema: "ikimon.production-phase-result/v1", phase: "materialize", status: "succeeded",
    source_sha: materializationSourceSha, job_id: materializationJobId,
    bundle_hash: bundleHash, manifest_hash: manifestHash,
    object_key: String(manifestUpload?.key || manifestKey),
  };
  await mkdir(".deploy", { recursive: true });
  await writeFile(".deploy/production-phase-materialize.json", `${JSON.stringify(phaseResult, null, 2)}\n`, "utf8");
  console.log(JSON.stringify(phaseResult));
}

async function resolveGuidePolicyD1Target() {
  const configPath = join(scriptDir, "..", "wrangler.jsonc");
  const config = parseJsonc(await readFile(configPath, "utf8"));
  const environment = config?.env?.[targetEnv] ?? {};
  const databases = environment.d1_databases ?? config?.d1_databases ?? [];
  const observationDatabase = databases.find((entry) => entry?.binding === "OBS_DB");
  const databaseId = String(observationDatabase?.database_id ?? "").trim();
  const databaseName = String(observationDatabase?.database_name ?? "").trim();
  if (!databaseId || !databaseName) {
    throw new Error(`guide_policy_d1_binding_missing:${targetEnv}`);
  }
  return { databaseId, databaseName };
}

async function configureGuidePolicyD1Source() {
  if (!guidePolicyD1ReadToken || !/^[a-f0-9]{32}$/u.test(guidePolicyD1AccountId)) {
    configureGuideSpotLocationPolicyD1(null);
    return;
  }
  const target = await resolveGuidePolicyD1Target();
  configureGuideSpotLocationPolicyD1({
    accountId: guidePolicyD1AccountId,
    databaseId: target.databaseId,
    databaseName: target.databaseName,
    apiToken: guidePolicyD1ReadToken,
    requestTimeoutMs: 15_000,
  });
}

const { buildApp } = await import(new URL("../../src/app.ts", import.meta.url));
await configureGuidePolicyD1Source();
if (targetEnv === "staging") {
  process.env.ENABLE_DEV_DUMMY_ADMIN ||= "1";
  process.env.DEV_DUMMY_ADMIN_TOKEN ||= "materialize-admin-preview";
}
const app = buildApp();
await app.ready();

const tempDir = await mkdtemp(join(tmpdir(), "ikimon-original-ui-"));
const targets = await resolveTargetPaths();
const rendered = [];
const renderedStatic = [];
let bundleHash = "";
let materializeSkipped = false;
let skipReason = execute ? "not_requested" : "dry_run";
let previousManifestSummary = null;
let manifestUpload = { ok: false, key: manifestKey, skipped: true, reason: "not_executed" };
const uploadSummary = { updated: 0, uploaded: 0, reused: 0, skipped: 0, failed: 0, resumed: 0, checkpoints: 0, durationMs: 0, uiR2PutCount: 0, bulkFallbacks: 0 };

if (execute && directR2 && impactReceipt?.reuse_decision === "REUSE_EXACT") {
  const provenance = impactReceipt.prior_artifact_provenance;
  bundleHash = provenance.bundle_hash;
  materializeSkipped = true;
  skipReason = "reuse_exact_binding_receipt";
  manifestUpload = {
    ok: true, skipped: true, reason: skipReason, key: provenance.manifest_key,
    sha256: provenance.manifest_sha256 || null, versionPrefix: provenance.version_prefix,
    pointerKey: provenance.pointer_key, transport: "wrangler-r2",
  };
  events.push({ command: "reuse exact derived UI artifact from binding receipt", exitCode: 0,
    durationMs: 0, updated: 0, skipped: 0, failed: 0, uiR2PutCount: 0 });
  await app.close();
  await rm(tempDir, { recursive: true, force: true });
  const result = {
    ok: true, sourceSha: materializationSourceSha, mode: "execute", r2WritesRequested: true,
    r2WritesExecuted: false, bucket, targetEnv, scope, transport: "wrangler-r2", concurrency,
    skipIfUnchanged, impactReceipt: { locator: impactReceiptPath, receiptDigest: impactReceipt.receipt_digest,
      reuseDecision: impactReceipt.reuse_decision, artifactIdentityDigest: impactReceipt.artifact_identity_digest },
    manifestKey, bundleHash, materializeSkipped, skipReason, previousManifest: null,
    manifestUpload, uploadSummary, rendered: [], renderedStatic: [], events,
  };
  const resultText = `${JSON.stringify(result, null, 2)}\n`;
  if (outputPath) await writeFile(outputPath, resultText, "utf8");
  console.log(resultText);
  await writeProductionPhaseResult(manifestUpload);
  process.exit(0);
}

try {
  for (const pathname of targets) {
    const renderUrl = renderUrlForPath(pathname);
    const response = await app.inject({
      method: "GET",
      url: renderUrl,
      headers: {
        accept: "text/html",
        "cache-control": "no-store",
      }
    });
    const contentType = String(response.headers["content-type"] ?? "");
    const ok = response.statusCode >= 200 && response.statusCode < 300 && contentType.includes("text/html");
    auditAnonymousHtmlShell(pathname, response.body);
    events.push({
      command: renderUrl === pathname ? `render ${pathname}` : `render ${pathname} via ${renderUrl}`,
      exitCode: ok ? 0 : 1,
      durationMs: 0,
      status: response.statusCode,
      contentType
    });
    if (!ok) {
      throw new Error(`Failed to render ${pathname}: ${response.statusCode} ${contentType}`);
    }
    const key = originalUiHtmlKeyForPublicPath(pathname);
    const filePath = join(tempDir, key.replaceAll("/", "__"));
    const materializedHtml = compactMaterializedCapture(response.body);
    await writeFile(filePath, materializedHtml, "utf8");
    rendered.push({
      pathname,
      key,
      bytes: Buffer.byteLength(materializedHtml),
      sha256: sha256(materializedHtml),
      identitySha256: stableHtmlSha256(materializedHtml),
      filePath,
      contentType: "text/html"
    });
  }

  const staticPathsToRender = explicitPaths.length === 0 ? staticAssetPaths : [];
  for (const pathname of staticPathsToRender) {
    const expectedContentType = staticContentType(pathname);
    const response = await renderStaticAsset(app, pathname);
    const contentType = String(response.headers["content-type"] ?? "");
    const ok = response.statusCode >= 200 && response.statusCode < 300 && contentType.includes(expectedContentType.split(";")[0]);
    events.push({
      command: `render-static ${pathname}`,
      exitCode: ok ? 0 : 1,
      durationMs: 0,
      status: response.statusCode,
      contentType
    });
    if (!ok) {
      throw new Error(`Failed to render static ${pathname}: ${response.statusCode} ${contentType}`);
    }
    const key = originalUiStaticKey(pathname);
    const filePath = join(tempDir, key.replaceAll("/", "__"));
    const payload = response.rawPayload ?? Buffer.from(response.body);
    auditCanonicalStaticOrigin(pathname, payload);
    await writeFile(filePath, payload);
    renderedStatic.push({
      pathname,
      key,
      bytes: payload.byteLength,
      sha256: sha256(payload),
      identitySha256: sha256(payload),
      filePath,
      contentType: expectedContentType
    });
  }

  const bundleEntries = [
    ...rendered.map(buildBundleEntry),
    ...renderedStatic.map(buildBundleEntry)
  ];
  bundleHash = computeBundleHash(bundleEntries);

  if (execute) {
    const uploadStartedAt = Date.now();
    const allItems = [...rendered, ...renderedStatic];
    if (directR2) {
      manifestUpload = await directR2Sync(allItems, tempDir, bucket, impactReceipt);
      materializeSkipped = manifestUpload.status === "SKIPPED_UNCHANGED";
      skipReason = materializeSkipped ? "identity_unchanged" : `direct_${targetEnv}_r2`;
    } else {
      const state = await gatewayRequest({ op: "state" });
      let stagingPrewrite = null;
      let expectedPreviousPointer = null;
      if (targetEnv === "staging") {
        expectedPreviousPointer = state.current_pointer;
        const priorPointer = validateStagingPointerSnapshot(state.current_pointer);
        if (!outputPath) throw new Error("staging_prewrite_evidence_output_required");
        const prewrite = await gatewayRequest({
          op: "prewrite",
          run_id: materializationJobId,
          expected_previous_pointer: expectedPreviousPointer
        });
        const prewriteReceipt = validateStagingPrewriteResponse(prewrite, expectedPreviousPointer);
        const prewriteState = await gatewayRequest({ op: "prewrite-state", run_id: materializationJobId });
        const prewriteReadback = validateStagingPrewriteResponse(prewriteState, expectedPreviousPointer);
        if (prewriteReadback.runId !== prewriteReceipt.runId || prewriteReadback.receiptSha256 !== prewriteReceipt.receiptSha256) {
          throw new Error("staging_prewrite_receipt_readback_mismatch");
        }
        stagingPrewrite = {
          schema: "ikimon.r2-pointer-prewrite/v1",
          jobId: materializationJobId,
          sourceSha: materializationSourceSha,
          targetEnv: "staging",
          accountId: priorPointer.accountId,
          bucket: stagingBucket,
          key: stagingPointerKey,
          priorPointerExists: priorPointer.exists,
          priorPointerBodyBase64: priorPointer.bytesBase64,
          priorPointerSha256: priorPointer.sha256,
          bundleHash,
          prewriteReceiptRunId: prewriteReceipt.runId,
          prewriteReceiptSha256: prewriteReceipt.receiptSha256,
          observedAt: new Date().toISOString()
        };
        stagingPrewrite.evidenceSha256 = await persistPrewriteEvidence(`${outputPath}.prewrite.json`, stagingPrewrite);
      }
      previousManifestSummary = {
        bundleHash: state.current_manifest_hash || null,
        checkpointCount: Array.isArray(state.completed) ? state.completed.length : 0,
        ...(stagingPrewrite ? { accountId: stagingPrewrite.accountId, pointerPrewriteEvidence: `${outputPath}.prewrite.json`, priorPointerSha256: stagingPrewrite.priorPointerSha256, priorPointerExists: stagingPrewrite.priorPointerExists } : {})
      };
      if (state.same_manifest) {
        if (targetEnv === "staging") throw new Error("staging_pointer_readback_required_for_unchanged_manifest");
        materializeSkipped = true;
        skipReason = "bundle_hash_match";
        uploadSummary.skipped = bundleEntries.length;
        manifestUpload = { ok: true, skipped: true, reason: "unchanged_bundle", versionPrefix: `original-ui/versions/${bundleHash}` };
      } else {
        const completed = new Map((Array.isArray(state.completed) ? state.completed : []).map((item) => [item.key, item.sha256]));
        const pending = allItems.filter((item) => {
          const key = item.key.replace(/^original-ui\//, "");
          if (completed.get(key) === item.sha256) { uploadSummary.skipped += 1; uploadSummary.resumed += 1; return false; }
          return true;
        });
        uploadSummary.uiR2PutCount = pending.length;
        let checkpointSerial = Promise.resolve();
        const persistCheckpoint = () => {
          const snapshot = [...completed.entries()].map(([key, sha256]) => ({ key, sha256 }));
          checkpointSerial = checkpointSerial.then(async () => {
            await gatewayRequest({ op: "checkpoint", completed: snapshot });
            uploadSummary.checkpoints += 1;
          });
          return checkpointSerial;
        };
        try {
          await runPool(pending, concurrency, async (item) => {
            const key = item.key.replace(/^original-ui\//, "");
            const payload = await readFile(item.filePath);
            const result = await gatewayRequest({
              op: "put",
              key,
              sha256: gatewayPutSha256(item),
              content_type: materializationGatewayContentType(item.contentType),
              body_base64: payload.toString("base64")
            });
            completed.set(key, item.sha256);
            if (result.status === "skipped") uploadSummary.skipped += 1;
            else uploadSummary.updated += 1;
            if (completed.size % checkpointInterval === 0) await persistCheckpoint();
          });
          await persistCheckpoint();
          if (explicitPaths.length === 0) {
            uploadSummary.durationMs = Date.now() - uploadStartedAt;
            manifestUpload = await gatewayRequest({
              op: "finalize",
              items: allItems.map((item) => ({ key: item.key.replace(/^original-ui\//, ""), sha256: item.sha256 })),
              ...(stagingPrewrite ? {
                expected_previous_pointer: expectedPreviousPointer,
                prewrite_receipt: { run_id: stagingPrewrite.prewriteReceiptRunId, receipt_sha256: stagingPrewrite.prewriteReceiptSha256 },
                require_pointer_readback: true
              } : {}),
              summary: {
                updated: uploadSummary.updated,
                skipped: uploadSummary.skipped,
                failed: uploadSummary.failed,
                resumed: uploadSummary.resumed,
                checkpoints: uploadSummary.checkpoints,
                duration_ms: uploadSummary.durationMs
              }
            });
            if (stagingPrewrite) {
              const pointerReadback = validateStagingPointerReadback(manifestUpload.pointer_readback, { accountId: stagingPrewrite.accountId }, bundleHash);
              manifestUpload = { ...manifestUpload, pointerReadback };
              const releaseReportBinding = { manifestHash: String(manifestUpload.sha256 ?? bundleHash), pointerSha256: pointerReadback.sha256 };
              await persistPostwriteEvidence(`${outputPath}.postwrite.json`, {
                schema: "ikimon.r2-pointer-postwrite/v1",
                jobId: materializationJobId,
                prewriteEvidenceSha256: stagingPrewrite.evidenceSha256,
                targetEnv: "staging",
                sourceSha: materializationSourceSha,
                accountId: stagingPrewrite.accountId,
                bucket: stagingBucket,
                key: stagingPointerKey,
                bundleHash,
                pointerReadback,
                releaseReportBinding
              });
            }
          } else {
            manifestUpload = { ok: true, skipped: true, reason: "explicit_paths_not_finalized" };
          }
          skipReason = state.current_manifest_hash ? "bundle_hash_changed" : "no_current_pointer";
        } catch (error) {
          uploadSummary.failed += 1;
          await persistCheckpoint().catch(() => {});
          throw error;
        }
      }
    }
    uploadSummary.durationMs = Date.now() - uploadStartedAt;
    events.push({
      command: `${directR2 ? `direct ${targetEnv} wrangler r2` : "signed r2 gateway"} sync objects=${bundleEntries.length} concurrency=${concurrency}`,
      exitCode: 0,
      durationMs: uploadSummary.durationMs,
      ...uploadSummary
    });
  }
} finally {
  await app.close();
  await rm(tempDir, { recursive: true, force: true });
}

const result = {
  ...(noPointer ? { schema: noPointerEvidenceSchema } : {}),
  ok: true,
  sourceSha: materializationSourceSha,
  mode: execute ? "execute" : "dry-run",
  wallMs: Date.now() - runStartedAt,
  spawnCount: spawnLog.length,
  spawnLog,
  status: manifestUpload?.status ?? (materializeSkipped ? "SKIPPED" : null),
  pending_pointer: manifestUpload?.pending_pointer ?? null,
  r2WritesRequested: execute,
  r2WritesExecuted: execute && !materializeSkipped,
  bucket,
  targetEnv,
  scope,
  transport: directR2 ? "wrangler-r2" : "signed-gateway",
  concurrency,
  skipIfUnchanged,
  impactReceipt: impactReceipt ? {
    locator: impactReceiptPath,
    receiptDigest: impactReceipt.receipt_digest,
    reuseDecision: impactReceipt.reuse_decision,
    artifactIdentityDigest: impactReceipt.artifact_identity_digest,
  } : null,
  manifestKey,
  bundleHash,
  materializeSkipped,
  skipReason,
  previousManifest: previousManifestSummary,
  manifestUpload,
  uploadSummary,
  rendered: rendered.map(({ pathname, key, bytes, sha256: contentSha256, identitySha256 }) => ({ pathname, key, bytes, sha256: contentSha256, identitySha256 })),
  renderedStatic: renderedStatic.map(({ pathname, key, bytes, sha256: contentSha256, identitySha256 }) => ({ pathname, key, bytes, sha256: contentSha256, identitySha256 })),
  events
};

const resultText = `${JSON.stringify(result, null, 2)}\n`;
if (outputPath) {
  await writeFile(outputPath, resultText, "utf8");
}
console.log(resultText);
await writeProductionPhaseResult(manifestUpload);
