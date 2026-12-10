import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";
import { PHOTO_UPLOAD_PREPARATION_SCRIPT } from "./photoUploadPreparation.js";

type FaceResult = { available: boolean; redacted: boolean; faceCount: number; error: string | null; detector: string };
type Options = {
  width?: number;
  height?: number;
  fail?: boolean;
  gif?: boolean;
  type?: string;
  size?: number;
  unsupported?: boolean;
  nullContext?: boolean;
  transparent?: boolean;
  encodedBytes?: number;
  faceDetector?: () => Promise<FaceResult>;
  bitmapRejectsWithOptions?: boolean;
};

function fixture(options: Options = {}) {
  let closed = 0;
  let decoded = 0;
  let drawn: number[] = [];
  const encodings: { type: string; quality: number }[] = [];
  const encode = (type: string, quality: number) => {
    encodings.push({ type, quality });
    const actual = options.unsupported && type === "image/webp" ? "image/png" : type;
    return {
      data: `data:${actual};base64,ZmFrZQ==`,
      type: actual,
      ...(typeof options.encodedBytes === "number" ? { size: options.encodedBytes } : {}),
    };
  };
  const imageData = options.transparent
    ? new Uint8ClampedArray([255, 0, 0, 255, 0, 255, 0, 128])
    : new Uint8ClampedArray([255, 0, 0, 255, 0, 255, 0, 255]);
  const canvas = {
    width: 0, height: 0,
    getContext: () => options.nullContext ? null : ({
      drawImage: (_: unknown, _x: number, _y: number, width: number, height: number) => { drawn = [width, height]; },
      getImageData: () => ({ data: imageData }),
    }),
    toBlob: (callback: (blob: unknown) => void, type: string, quality: number) => callback(encode(type, quality)),
    toDataURL: (type: string) => encode(type, 0.88).data,
  };
  const type = options.gif ? "image/gif" : options.type ?? "image/png";
  const file = { name: options.gif ? "photo.gif" : `field.photo.${type === "image/jpeg" ? "jpg" : "png"}`, type, size: options.size, data: `data:${type};base64,b3JpZ2luYWw=` };
  class Reader { result = ""; onload?: () => void; onerror?: () => void; readAsDataURL(blob: { data: string }) { this.result = blob.data; this.onload?.(); } }
  let created = 0;
  const scratchSizes: number[][] = [];
  const faceDetector = options.faceDetector;
  const bitmapCalls: { hasOptions: boolean }[] = [];
  let elementLoads = 0;
  class ElementImage {
    naturalWidth = options.width ?? 4000;
    naturalHeight = options.height ?? 3000;
    width = this.naturalWidth;
    height = this.naturalHeight;
    onload?: () => void;
    onerror?: () => void;
    set src(_: string) { elementLoads++; this.onload?.(); }
  }
  const context = vm.createContext({
    FileReader: Reader,
    URL: { createObjectURL: () => "blob:photo-upload", revokeObjectURL: () => undefined },
    Image: ElementImage,
    window: {
      createImageBitmap: async (...args: unknown[]) => {
        bitmapCalls.push({ hasOptions: args.length > 1 && args[1] !== undefined });
        if (options.bitmapRejectsWithOptions && args[1] !== undefined) throw new Error("bitmap_orientation_unsupported");
        decoded++;
        return { width: options.width ?? 4000, height: options.height ?? 3000, close: () => { closed++; } };
      },
      ...(faceDetector ? {
        ikimonFacePrivacy: {
          redactCanvasFaces: async (scratch: { width: number; height: number }) => { scratchSizes.push([scratch.width, scratch.height]); return faceDetector(); },
          summarizeFacePrivacy: (raw: FaceResult) => ({ detector: raw.detector, status: raw.redacted ? "redacted" : raw.available ? "no_faces" : "unavailable", faceCount: raw.faceCount, error: raw.error }),
        },
      } : {}),
    },
    document: {
      createElement: () => {
        if (options.fail) throw new Error("canvas unavailable");
        created++;
        // The first canvas is the upload canvas; later ones are face-check scratch copies.
        return created === 1 ? canvas : { width: 0, height: 0, getContext: () => ({ drawImage: () => undefined }) };
      },
    },
    input: file,
  });
  new vm.Script(PHOTO_UPLOAD_PREPARATION_SCRIPT + "\nresult = preparePhotoUpload(input);\nstatus = result.then((upload) => photoFacePrivacyStatus(upload));").runInContext(context);
  return { result: context.result as Promise<{ filename: string; mimeType: string; base64Data: string; facePrivacy?: { status: string; error: string | null; faceCount?: number; detector?: string } }>, status: context.status as Promise<string>, facts: () => ({ closed, decoded, drawn, encodings, canvas, scratchSizes, bitmapCalls, elementLoads: () => elementLoads }) };
}

async function waitForFace<T extends { facePrivacy?: unknown }>(result: T): Promise<T> {
  for (let attempt = 0; attempt < 50 && !result.facePrivacy; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 1));
  }
  return result;
}

test("large photos use WebP and release decoded/canvas memory", async () => {
  const f = fixture();
  const result = await waitForFace(await f.result);
  assert.equal(result.filename, "field.photo.webp");
  assert.equal(result.mimeType, "image/webp");
  assert.match(result.base64Data, /^data:image\/webp;base64,/);
  assert.deepEqual(f.facts().drawn, [2560, 1920]);
  assert.deepEqual(f.facts().encodings, [{ type: "image/webp", quality: 0.88 }]);
  assert.equal(result.facePrivacy?.status, "pending");
  assert.equal(f.facts().closed, 1);
  assert.equal(f.facts().canvas.width, 1);
  assert.equal(f.facts().canvas.height, 1);
});

test("small and portrait photos do not upscale and respect the longest edge", async () => {
  const small = fixture({ width: 800, height: 600 }); await small.result;
  assert.deepEqual(small.facts().drawn, [800, 600]);
  const portrait = fixture({ width: 3000, height: 4000 }); await portrait.result;
  assert.deepEqual(portrait.facts().drawn, [1920, 2560]);
});

test("unsupported WebP preserves alpha-safe PNG without MIME mislabelling", async () => {
  const f = fixture({ unsupported: true });
  const result = await f.result;
  assert.equal(result.filename, "field.photo.png");
  assert.equal(result.mimeType, "image/png");
  assert.match(result.base64Data, /^data:image\/png;base64,/);
  assert.deepEqual(f.facts().encodings.map(({ type }) => type), ["image/webp", "image/webp", "image/png"]);
});

test("unsupported WebP falls back to JPEG only for opaque JPEG input", async () => {
  const f = fixture({ unsupported: true, type: "image/jpeg" });
  const result = await f.result;
  assert.equal(result.filename, "field.photo.jpg");
  assert.equal(result.mimeType, "image/jpeg");
  assert.match(result.base64Data, /^data:image\/jpeg;base64,/);
  assert.deepEqual(f.facts().encodings.map(({ type }) => type), ["image/webp", "image/webp", "image/jpeg"]);
});

test("GIF bypass and preparation failures retain the original with privacy state", async () => {
  const gif = fixture({ gif: true });
  assert.equal((await gif.result).mimeType, "image/gif");
  assert.equal(gif.facts().decoded, 0);
  for (const options of [{ fail: true }, { nullContext: true }, { width: 0 }]) {
    const f = fixture(options);
    const result = await f.result;
    assert.equal(result.base64Data, "data:image/png;base64,b3JpZ2luYWw=");
    assert.equal(result.facePrivacy?.error, "photo_canvas_fallback");
    assert.equal(f.facts().closed, 1);
  }
});

test("a failed EXIF-aware decode falls back to the element loader, never to unoriented bitmap decoding", async () => {
  const f = fixture({ bitmapRejectsWithOptions: true, width: 3000, height: 4000 });
  const result = await f.result;
  assert.equal(result.filename, "field.photo.webp");
  assert.equal(result.mimeType, "image/webp");
  assert.match(result.base64Data, /^data:image\/webp;base64,/);
  assert.deepEqual(f.facts().drawn, [1920, 2560]);
  assert.equal(f.facts().decoded, 0);
  assert.equal(f.facts().elementLoads(), 1);
  assert.deepEqual(f.facts().bitmapCalls, [{ hasOptions: true }]);
  assert.ok(f.facts().bitmapCalls.every((call) => call.hasOptions));
});

test("already smaller originals can be reused without dropping privacy metadata", async () => {
  const f = fixture({ width: 800, height: 600, size: 1, type: "image/jpeg" });
  const result = await waitForFace(await f.result);
  assert.equal(result.base64Data, "data:image/jpeg;base64,b3JpZ2luYWw=");
  assert.equal(result.filename, "field.photo.jpg");
  assert.equal(result.mimeType, "image/jpeg");
  assert.equal(result.facePrivacy?.status, "pending");
});

test("does not reuse an original that is larger than the encoded payload", async () => {
  const f = fixture({ width: 800, height: 600, size: 5, type: "image/jpeg" });
  const result = await f.result;
  assert.equal(result.filename, "field.photo.webp");
  assert.equal(result.mimeType, "image/webp");
  assert.match(result.base64Data, /^data:image\/webp;base64,/);
});

test("does not reuse an AVIF original that the upload API does not accept", async () => {
  const f = fixture({ width: 800, height: 600, size: 1, type: "image/avif" });
  const result = await f.result;
  assert.equal(result.filename, "field.photo.webp");
  assert.equal(result.mimeType, "image/webp");
  assert.match(result.base64Data, /^data:image\/webp;base64,/);
});

test("face check marks face-free photos no_faces on a downscaled copy without changing the upload", async () => {
  const f = fixture({ faceDetector: async () => ({ available: true, redacted: false, faceCount: 0, error: null, detector: "mediapipe_wasm_face_detector" }) });
  const result = await waitForFace(await f.result);
  assert.equal(result.facePrivacy?.status, "no_faces");
  assert.equal(result.facePrivacy?.detector, "mediapipe_wasm_face_detector");
  assert.deepEqual(f.facts().scratchSizes, [[640, 480]]);
  assert.deepEqual(f.facts().drawn, [2560, 1920]);
  assert.match(result.base64Data, /^data:image\/webp;base64,/);
});

test("detected faces keep the photo pending so it is never syndicated externally", async () => {
  const f = fixture({ faceDetector: async () => ({ available: true, redacted: true, faceCount: 2, error: null, detector: "mediapipe_wasm_face_detector" }) });
  const result = await waitForFace(await f.result);
  assert.equal(result.facePrivacy?.status, "pending");
  assert.equal(result.facePrivacy?.error, "faces_detected");
  assert.equal(result.facePrivacy?.faceCount, 2);
});

test("an unavailable or failing detector never reports no_faces", async () => {
  const unavailable = await waitForFace(await fixture({ faceDetector: async () => ({ available: false, redacted: false, faceCount: 0, error: "wasm_face_detector_failed", detector: "mediapipe_wasm_face_detector" }) }).result);
  assert.equal(unavailable.facePrivacy?.status, "unavailable");
  const throwing = await waitForFace(await fixture({ faceDetector: async () => { throw new Error("boom"); } }).result);
  assert.equal(throwing.facePrivacy?.status, "unavailable");
  assert.equal(throwing.facePrivacy?.error, "face_check_failed");
});

test("the upload request carries only a server-accepted face privacy status", () => {
  const context = vm.createContext({ window: {}, document: {}, FileReader: class {} });
  new vm.Script(PHOTO_UPLOAD_PREPARATION_SCRIPT + "\nstatuses = [photoFacePrivacyStatus({ facePrivacy: { status: 'no_faces' } }), photoFacePrivacyStatus({ facePrivacy: { status: 'unavailable' } }), photoFacePrivacyStatus({ facePrivacy: { status: 'redacted' } }), photoFacePrivacyStatus({}), photoFacePrivacyStatus(null)];").runInContext(context);
  assert.equal(JSON.stringify(context.statuses), JSON.stringify(["no_faces", "unavailable", "pending", "pending", "pending"]));
});

test("preparePhotoUpload reuses in-flight/completed work for the same file and starts face check after encoding", async () => {
  let decoded = 0;
  let encoded = 0;
  let faceCheckStartedAfterEncodeFinished = false;
  let resolveBlob!: (blob: unknown) => void;
  const blobReady = new Promise((resolve) => { resolveBlob = resolve; });
  const file = { name: "heavy.jpg", type: "image/jpeg", size: 8_000_000 };
  class Reader { result = ""; onload?: () => void; readAsDataURL(blob: { data: string }) { this.result = blob.data; this.onload?.(); } }
  const context = vm.createContext({
    FileReader: Reader,
    window: {
      createImageBitmap: async () => { decoded++; return { width: 4000, height: 3000, close: () => undefined }; },
      ikimonFacePrivacy: {
        redactCanvasFaces: async () => {
          faceCheckStartedAfterEncodeFinished = encoded === 1;
          return { available: true, redacted: false, faceCount: 0, error: null, detector: "mediapipe_wasm_face_detector" };
        },
        summarizeFacePrivacy: (raw: FaceResult) => ({ detector: raw.detector, status: "no_faces", faceCount: raw.faceCount, error: raw.error }),
      },
    },
    document: {
      createElement: () => ({
        width: 0, height: 0,
        getContext: () => ({ drawImage: () => undefined }),
        toBlob: (callback: (blob: unknown) => void, type: string) => {
          void blobReady.then(() => { encoded++; callback({ data: `data:${type};base64,ZmFrZQ==`, type }); });
        },
      }),
    },
    input: file,
  });
  new vm.Script(PHOTO_UPLOAD_PREPARATION_SCRIPT + "\nfirst = preparePhotoUpload(input);\nsecond = preparePhotoUpload(input);").runInContext(context);
  await new Promise((r) => setTimeout(r, 10));
  resolveBlob(undefined);
  const [a, b] = await Promise.all([context.first as Promise<unknown>, context.second as Promise<unknown>]);
  assert.equal(faceCheckStartedAfterEncodeFinished, true);
  assert.equal(decoded, 1);
  assert.equal(encoded, 1);
  assert.deepEqual(a, b);
});

test("PNG rule: keeps PNG only when transparent pixels exist and size <= 2MB", async () => {
  const transparentSmall = await fixture({
    width: 800,
    height: 600,
    type: "image/png",
    size: 1024,
    encodedBytes: 2048,
    transparent: true,
  }).result;
  assert.equal(transparentSmall.mimeType, "image/png");
  assert.equal(transparentSmall.filename, "field.photo.png");

  const opaqueSmall = await fixture({
    width: 800,
    height: 600,
    type: "image/png",
    size: 1024,
    encodedBytes: 2048,
    transparent: false,
  }).result;
  assert.equal(opaqueSmall.mimeType, "image/webp");
  assert.equal(opaqueSmall.filename, "field.photo.webp");

  const overTwoMb = await fixture({
    width: 800,
    height: 600,
    type: "image/png",
    size: 2 * 1024 * 1024 + 1,
    encodedBytes: 2 * 1024 * 1024 + 100,
    transparent: true,
  }).result;
  assert.equal(overTwoMb.mimeType, "image/webp");
  assert.equal(overTwoMb.filename, "field.photo.webp");
});

test("preparePhotoUpload returns the encoded upload before an unresolved face detection finishes", async () => {
  const f = fixture({ faceDetector: () => new Promise<FaceResult>(() => {}) });
  const result = await f.result;
  assert.equal(result.filename, "field.photo.webp");
  assert.equal(result.mimeType, "image/webp");
  assert.match(result.base64Data, /^data:image\/webp;base64,/);
  assert.equal(result.facePrivacy, undefined);
  assert.equal(await f.status, "pending");
});

test("a completed face detection is written to the already returned upload object", async () => {
  const f = fixture({ faceDetector: async () => ({ available: true, redacted: false, faceCount: 0, error: null, detector: "mediapipe_wasm_face_detector" }) });
  const result = await f.result;
  await waitForFace(result);
  assert.notEqual(result.facePrivacy, undefined);
  assert.equal(result.facePrivacy?.status, "no_faces");
  assert.equal(result.facePrivacy?.detector, "mediapipe_wasm_face_detector");
  assert.match(result.base64Data, /^data:image\/webp;base64,/);
});

test("the face check scratch copy is capped at 640px on its longest edge", async () => {
  const f = fixture({ width: 4000, height: 3000, faceDetector: async () => ({ available: true, redacted: false, faceCount: 0, error: null, detector: "mediapipe_wasm_face_detector" }) });
  const result = await waitForFace(await f.result);
  assert.deepEqual(f.facts().scratchSizes, [[640, 480]]);
  assert.deepEqual(f.facts().drawn, [2560, 1920]);
  assert.equal(result.facePrivacy?.status, "no_faces");
});

test("preparePhotoUpload never runs more than two preparations at once", async () => {
  let active = 0;
  let peak = 0;
  let started = 0;
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  class Reader { result = ""; onload?: () => void; readAsDataURL(blob: { data: string }) { this.result = blob.data; this.onload?.(); } }
  const files = [0, 1, 2, 3].map((index) => ({ name: `photo-${index}.jpg`, type: "image/jpeg", size: 8_000_000 }));
  const context = vm.createContext({
    FileReader: Reader,
    window: {
      createImageBitmap: async () => {
        started += 1;
        active += 1;
        peak = Math.max(peak, active);
        await gate;
        return { width: 4000, height: 3000, close: () => undefined };
      },
    },
    document: {
      createElement: () => ({
        width: 0, height: 0,
        getContext: () => ({ drawImage: () => undefined }),
        toBlob: (callback: (blob: unknown) => void, type: string) => {
          active -= 1;
          callback({ data: `data:${type};base64,ZmFrZQ==`, type });
        },
      }),
    },
    inputs: files,
  });
  new vm.Script(PHOTO_UPLOAD_PREPARATION_SCRIPT + "\ntasks = inputs.map((file) => preparePhotoUpload(file));").runInContext(context);
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(started, 2);
  assert.equal(active, 2);
  release();
  const results = await Promise.all(context.tasks as Promise<unknown>[]);
  assert.equal(results.length, 4);
  assert.equal(started, 4);
  assert.equal(peak, 2);
});
