import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import sharp from "sharp";
import { buildApp } from "../app.js";
import { MAP_GLYPH_SUBSET_ASSET_LIST, MAP_STATIC_BASEMAP_ASSET } from "../ui/mapExplorerAssets.js";

async function withEnv(
  overrides: Record<string, string | undefined>,
  run: () => Promise<void>,
): Promise<void> {
  const previous = new Map<string, string | undefined>();
  for (const [key, value] of Object.entries(overrides)) {
    previous.set(key, process.env[key]);
    if (value === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = value;
    }
  }
  try {
    await run();
  } finally {
    for (const [key, value] of previous.entries()) {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
  }
}

test("ZUKAN raster brand assets are served from the canonical project asset root", async () => {
  const app = buildApp();
  try {
    for (const [url, width, height] of [
      ["/assets/brand/zukan-app-icon-192-v2.png", 192, 192],
      ["/assets/brand/zukan-ogp-default-v2.png", 1200, 630],
    ] as const) {
      const response = await app.inject({ method: "GET", url });
      assert.equal(response.statusCode, 200);
      assert.equal(response.headers["content-type"], "image/png");
      const metadata = await sharp(response.rawPayload).metadata();
      assert.equal(metadata.format, "png");
      assert.equal(metadata.width, width);
      assert.equal(metadata.height, height);
    }
  } finally {
    await app.close();
  }
});

test("legacy asset routes serve uploads from the legacy uploads root", async () => {
  const sandboxRoot = await mkdtemp(path.join(tmpdir(), "ikimon-legacy-assets-"));
  const publicRoot = path.join(sandboxRoot, "public");
  const uploadsRoot = path.join(sandboxRoot, "uploads");
  await mkdir(path.join(publicRoot, "assets"), { recursive: true });
  await mkdir(path.join(publicRoot, "assets", "audio", "guides", "lenri"), { recursive: true });
  await mkdir(path.join(publicRoot, "assets", "face-privacy", "mediapipe", "wasm"), { recursive: true });
  await mkdir(path.join(uploadsRoot, "photos"), { recursive: true });
  await writeFile(path.join(publicRoot, "assets", "brand.txt"), "brand");
  await writeFile(path.join(publicRoot, "assets", "audio", "guides", "lenri", "sample.mp3"), Buffer.from([0x49, 0x44, 0x33]));
  await writeFile(path.join(publicRoot, "assets", "face-privacy", "mediapipe", "vision_bundle.mjs"), "export default null;");
  await writeFile(path.join(publicRoot, "assets", "face-privacy", "mediapipe", "wasm", "vision_wasm_internal.wasm"), Buffer.from([0, 97, 115, 109]));
  await writeFile(path.join(publicRoot, "assets", "face-privacy", "blaze_face_short_range.tflite"), Buffer.from([1, 2, 3]));
  await writeFile(path.join(uploadsRoot, "photos", "sample.jpg"), "jpeg-bits");

  try {
    await withEnv(
      {
        LEGACY_PUBLIC_ROOT: publicRoot,
        LEGACY_UPLOADS_ROOT: uploadsRoot,
      },
      async () => {
        const app = buildApp();
        try {
          const assetResponse = await app.inject({
            method: "GET",
            url: "/assets/brand.txt",
          });
          assert.equal(assetResponse.statusCode, 200);
          assert.match(String(assetResponse.headers["content-type"] ?? ""), /^text\/plain/);
          assert.equal(assetResponse.body, "brand");

          const audioResponse = await app.inject({
            method: "GET",
            url: "/assets/audio/guides/lenri/sample.mp3",
          });
          assert.equal(audioResponse.statusCode, 200);
          assert.equal(audioResponse.headers["content-type"], "audio/mpeg");

          const moduleResponse = await app.inject({
            method: "GET",
            url: "/assets/face-privacy/mediapipe/vision_bundle.mjs",
          });
          assert.equal(moduleResponse.statusCode, 200);
          assert.match(String(moduleResponse.headers["content-type"] ?? ""), /^application\/javascript/);

          const wasmResponse = await app.inject({
            method: "GET",
            url: "/assets/face-privacy/mediapipe/wasm/vision_wasm_internal.wasm",
          });
          assert.equal(wasmResponse.statusCode, 200);
          assert.equal(wasmResponse.headers["content-type"], "application/wasm");

          const modelResponse = await app.inject({
            method: "GET",
            url: "/assets/face-privacy/blaze_face_short_range.tflite",
          });
          assert.equal(modelResponse.statusCode, 200);
          assert.equal(modelResponse.headers["content-type"], "application/octet-stream");

          const uploadResponse = await app.inject({
            method: "GET",
            url: "/uploads/photos/sample.jpg",
          });
          assert.equal(uploadResponse.statusCode, 200);
          assert.match(String(uploadResponse.headers["content-type"] ?? ""), /^image\/jpeg/);
          assert.equal(uploadResponse.body, "jpeg-bits");

          const legacyAliasResponse = await app.inject({
            method: "GET",
            url: "/data/uploads/photos/sample.jpg",
          });
          assert.equal(legacyAliasResponse.statusCode, 200);
          assert.match(String(legacyAliasResponse.headers["content-type"] ?? ""), /^image\/jpeg/);
          assert.equal(legacyAliasResponse.body, "jpeg-bits");
        } finally {
          await app.close();
        }
      },
    );
  } finally {
    await rm(sandboxRoot, { recursive: true, force: true });
  }
});

test("legacy asset routes fall back to public/uploads when uploads root env is stale", async () => {
  const sandboxRoot = await mkdtemp(path.join(tmpdir(), "ikimon-upload-fallback-"));
  const publicRoot = path.join(sandboxRoot, "public");
  const staleUploadsRoot = path.join(sandboxRoot, "stale-uploads");
  await mkdir(path.join(publicRoot, "uploads", "photos"), { recursive: true });
  await writeFile(path.join(publicRoot, "uploads", "photos", "fallback.jpg"), "jpeg-bits");

  await withEnv({
    LEGACY_PUBLIC_ROOT: publicRoot,
    LEGACY_UPLOADS_ROOT: staleUploadsRoot,
  }, async () => {
    const app = buildApp();
    try {
      const response = await app.inject({ method: "GET", url: "/uploads/photos/fallback.jpg" });
      assert.equal(response.statusCode, 200);
      assert.equal(response.body, "jpeg-bits");
    } finally {
      await app.close();
    }
  });
});

test("legacy upload routes do not serve active content types from public uploads", async () => {
  const sandboxRoot = await mkdtemp(path.join(tmpdir(), "ikimon-upload-active-content-"));
  const publicRoot = path.join(sandboxRoot, "public");
  const uploadsRoot = path.join(sandboxRoot, "uploads");
  await mkdir(path.join(publicRoot, "assets"), { recursive: true });
  await mkdir(path.join(uploadsRoot, "photos"), { recursive: true });
  await writeFile(path.join(publicRoot, "assets", "mark.svg"), "<svg xmlns=\"http://www.w3.org/2000/svg\"></svg>");
  await writeFile(path.join(uploadsRoot, "photos", "payload.svg"), "<svg xmlns=\"http://www.w3.org/2000/svg\"><script>alert(1)</script></svg>");
  await writeFile(path.join(uploadsRoot, "photos", "payload.html"), "<script>alert(1)</script>");

  try {
    await withEnv(
      {
        LEGACY_PUBLIC_ROOT: publicRoot,
        LEGACY_UPLOADS_ROOT: uploadsRoot,
      },
      async () => {
        const app = buildApp();
        try {
          const assetSvg = await app.inject({ method: "GET", url: "/assets/mark.svg" });
          assert.equal(assetSvg.statusCode, 200);
          assert.match(String(assetSvg.headers["content-type"] ?? ""), /^image\/svg\+xml/);

          const uploadSvg = await app.inject({ method: "GET", url: "/uploads/photos/payload.svg" });
          assert.equal(uploadSvg.statusCode, 404);

          const uploadHtml = await app.inject({ method: "GET", url: "/data/uploads/photos/payload.html" });
          assert.equal(uploadHtml.statusCode, 404);
        } finally {
          await app.close();
        }
      },
    );
  } finally {
    await rm(sandboxRoot, { recursive: true, force: true });
  }
});

test("thumb route resizes image and blocks invalid preset / traversal", async () => {
  const sandboxRoot = await mkdtemp(path.join(tmpdir(), "ikimon-thumb-"));
  const uploadsRoot = path.join(sandboxRoot, "uploads");
  await mkdir(path.join(uploadsRoot, "photos"), { recursive: true });
  const sourcePng = await sharp({
    create: { width: 1000, height: 1000, channels: 3, background: { r: 120, g: 180, b: 90 } },
  })
    .png()
    .toBuffer();
  await writeFile(path.join(uploadsRoot, "photos", "big.png"), sourcePng);

  try {
    await withEnv(
      {
        LEGACY_PUBLIC_ROOT: path.join(sandboxRoot, "public"),
        LEGACY_UPLOADS_ROOT: uploadsRoot,
      },
      async () => {
        const app = buildApp();
        try {
          const thumbResponse = await app.inject({
            method: "GET",
            url: "/thumb/sm/photos/big.png",
          });
          assert.equal(thumbResponse.statusCode, 200);
          assert.equal(thumbResponse.headers["content-type"], "image/webp");
          assert.ok(thumbResponse.rawPayload.length < sourcePng.length);
          const meta = await sharp(thumbResponse.rawPayload).metadata();
          assert.equal(meta.format, "webp");
          assert.ok(meta.width && meta.width <= 192);

          const cachedResponse = await app.inject({
            method: "GET",
            url: "/thumb/sm/photos/big.png",
            headers: { "if-none-match": String(thumbResponse.headers.etag ?? "") },
          });
          assert.equal(cachedResponse.statusCode, 304);

          const badPreset = await app.inject({ method: "GET", url: "/thumb/xxl/photos/big.png" });
          assert.equal(badPreset.statusCode, 404);

          const traversal = await app.inject({ method: "GET", url: "/thumb/sm/../secret.txt" });
          assert.equal(traversal.statusCode, 404);

          const nonImageExt = await app.inject({ method: "GET", url: "/thumb/sm/photos/big.txt" });
          assert.equal(nonImageExt.statusCode, 404);

          const missingImage = await app.inject({ method: "GET", url: "/thumb/md/photos/missing.jpg" });
          assert.equal(missingImage.statusCode, 200);
          assert.equal(missingImage.headers["content-type"], "image/webp");
          assert.ok(missingImage.rawPayload.length > 512);
        } finally {
          await app.close();
        }
      },
    );
  } finally {
    await rm(sandboxRoot, { recursive: true, force: true });
  }
});

test("lg thumbnails preserve photo aspect ratio for detail pages", async () => {
  const sandboxRoot = await mkdtemp(path.join(tmpdir(), "ikimon-thumb-lg-"));
  const uploadsRoot = path.join(sandboxRoot, "uploads");
  await mkdir(path.join(uploadsRoot, "photos"), { recursive: true });
  const sourcePng = await sharp({
    create: { width: 1600, height: 900, channels: 3, background: { r: 90, g: 140, b: 210 } },
  })
    .png()
    .toBuffer();
  await writeFile(path.join(uploadsRoot, "photos", "wide.png"), sourcePng);

  try {
    await withEnv(
      {
        LEGACY_PUBLIC_ROOT: path.join(sandboxRoot, "public"),
        LEGACY_UPLOADS_ROOT: uploadsRoot,
      },
      async () => {
        const app = buildApp();
        try {
          const thumbResponse = await app.inject({
            method: "GET",
            url: "/thumb/lg/photos/wide.png",
          });
          assert.equal(thumbResponse.statusCode, 200);
          const meta = await sharp(thumbResponse.rawPayload).metadata();
          assert.equal(meta.format, "webp");
          assert.equal(meta.width, 1280);
          assert.equal(meta.height, 720);
        } finally {
          await app.close();
        }
      },
    );
  } finally {
    await rm(sandboxRoot, { recursive: true, force: true });
  }
});

test("self-hosted CJK glyph subset PBFs are served with immutable caching and protobuf content type", async () => {
  const app = buildApp();
  try {
    for (const asset of MAP_GLYPH_SUBSET_ASSET_LIST) {
      const res = await app.inject({ method: "GET", url: asset.path });
      assert.equal(res.statusCode, 200);
      assert.equal(res.headers["content-type"], "application/x-protobuf");
      assert.equal(res.headers["cache-control"], "public, max-age=31536000, immutable");
      assert.equal(res.headers.etag, asset.etag);
      assert.equal(Buffer.compare(res.rawPayload, asset.content), 0);

      const notModified = await app.inject({
        method: "GET",
        url: asset.path,
        headers: { "if-none-match": asset.etag },
      });
      assert.equal(notModified.statusCode, 304);
    }
  } finally {
    await app.close();
  }
});

test("static basemap WebP is served with immutable caching and image/webp content type", async () => {
  const app = buildApp();
  try {
    const res = await app.inject({ method: "GET", url: MAP_STATIC_BASEMAP_ASSET.path });
    assert.equal(res.statusCode, 200);
    assert.equal(res.headers["content-type"], "image/webp");
    assert.equal(res.headers["cache-control"], "public, max-age=31536000, immutable");
    assert.equal(res.headers.etag, MAP_STATIC_BASEMAP_ASSET.etag);
    assert.equal(Buffer.compare(res.rawPayload, MAP_STATIC_BASEMAP_ASSET.content), 0);

    const notModified = await app.inject({
      method: "GET",
      url: MAP_STATIC_BASEMAP_ASSET.path,
      headers: { "if-none-match": MAP_STATIC_BASEMAP_ASSET.etag },
    });
    assert.equal(notModified.statusCode, 304);
  } finally {
    await app.close();
  }
});
