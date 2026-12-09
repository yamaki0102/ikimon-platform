/** 2560px WebP-first upload policy shared by browser photo entries. No network writes. */
export const PHOTO_UPLOAD_PREPARATION_SCRIPT = String.raw`
  const PHOTO_UPLOAD_MAX_EDGE = 2560;
  const PHOTO_UPLOAD_QUALITY = 0.88;
  const PHOTO_UPLOAD_PNG_MAX_BYTES = 2 * 1024 * 1024;
  const readFileAsDataUrl = (file) => new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(reader.error || new Error('file_read_failed'));
    reader.readAsDataURL(file);
  });
  const encodedDataUrl = (dataUrl, requestedType) => {
    const value = String(dataUrl || '');
    const match = /^data:(image\/(?:webp|jpeg|png));base64,[A-Za-z0-9+/]+={0,2}$/.exec(value);
    if (!match || match[1] !== requestedType) return null;
    return { dataUrl: value, mimeType: match[1] };
  };
  const encodedByteLength = (encoded) => {
    if (encoded && encoded.blob && typeof encoded.blob.size === 'number') {
      return encoded.blob.size;
    }
    const encodedPayload = String(encoded && encoded.dataUrl || '').split(',')[1] || '';
    return Math.floor((encodedPayload.length * 3) / 4)
      - (encodedPayload.endsWith('==') ? 2 : encodedPayload.endsWith('=') ? 1 : 0);
  };
  const hasTransparentPixels = (context, width, height) => {
    if (!context || typeof context.getImageData !== 'function') return false;
    try {
      const data = context.getImageData(0, 0, width, height).data;
      if (!data || typeof data.length !== 'number') return false;
      for (let index = 3; index < data.length; index += 4) {
        if (data[index] < 255) return true;
      }
      return false;
    } catch (_) {
      return false;
    }
  };
  const canvasToImage = (canvas, mimeType) => new Promise((resolve, reject) => {
    const fallback = () => {
      try {
        const encoded = encodedDataUrl(canvas.toDataURL(mimeType, PHOTO_UPLOAD_QUALITY), mimeType);
        resolve(encoded ? { ...encoded, blob: null } : null);
      }
      catch (error) { reject(error); }
    };
    if (typeof canvas.toBlob !== 'function') { fallback(); return; }
    try {
      canvas.toBlob((blob) => {
        if (!blob || String(blob.type || '').toLowerCase() !== mimeType) { fallback(); return; }
        const reader = new FileReader();
        reader.onload = () => {
          const encoded = encodedDataUrl(reader.result, mimeType);
          resolve(encoded ? { ...encoded, blob } : null);
        };
        reader.onerror = () => fallback();
        reader.readAsDataURL(blob);
      }, mimeType, PHOTO_UPLOAD_QUALITY);
    } catch (_) { fallback(); }
  });
  const loadImageElementForUpload = (file) => new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => { URL.revokeObjectURL(url); resolve(image); };
    image.onerror = () => { URL.revokeObjectURL(url); reject(new Error('photo_decode_failed')); };
    image.src = url;
  });
  const loadImageForUpload = async (file) => {
    const createBitmap = typeof window.createImageBitmap === 'function'
      ? window.createImageBitmap.bind(window)
      : (typeof createImageBitmap === 'function' ? createImageBitmap : null);
    if (createBitmap) {
      try { return await createBitmap(file, { imageOrientation: 'from-image' }); }
      catch (_) {
        try { return await createBitmap(file); }
        catch (_) { /* Fall back to HTMLImageElement decoding below. */ }
      }
    }
    return await loadImageElementForUpload(file);
  };
  // Detection only: runs ZUKAN's same-origin face detector (window.ikimonFacePrivacy) on a
  // scratch copy, so the uploaded photo is never modified here. "no_faces" lets the photo
  // qualify for external publication feeds; detected faces stay "pending" (not syndicated).
  const PHOTO_FACE_CHECK_MAX_EDGE = 640;
  const checkFacesForUpload = async (sourceCanvas) => {
    const api = typeof window !== 'undefined' ? window.ikimonFacePrivacy : null;
    if (!api || typeof api.redactCanvasFaces !== 'function' || typeof api.summarizeFacePrivacy !== 'function') {
      return { detector: 'none', status: 'pending', faceCount: 0, error: 'face_detector_not_loaded' };
    }
    try {
      const scale = Math.min(1, PHOTO_FACE_CHECK_MAX_EDGE / Math.max(sourceCanvas.width, sourceCanvas.height));
      const scratch = document.createElement('canvas');
      scratch.width = Math.max(1, Math.round(sourceCanvas.width * scale));
      scratch.height = Math.max(1, Math.round(sourceCanvas.height * scale));
      const scratchContext = scratch.getContext('2d');
      if (!scratchContext) return { detector: 'none', status: 'unavailable', faceCount: 0, error: 'face_check_canvas_unavailable' };
      scratchContext.drawImage(sourceCanvas, 0, 0, scratch.width, scratch.height);
      const summary = api.summarizeFacePrivacy(await api.redactCanvasFaces(scratch, {}));
      scratch.width = 1; scratch.height = 1;
      if (summary.status === 'redacted') return { ...summary, status: 'pending', error: 'faces_detected' };
      return summary;
    } catch (_) {
      return { detector: 'unknown', status: 'unavailable', faceCount: 0, error: 'face_check_failed' };
    }
  };
  const photoFacePrivacyStatus = (upload) => {
    const status = upload && upload.facePrivacy && upload.facePrivacy.status;
    return status === 'no_faces' || status === 'unavailable' ? status : 'pending';
  };
  const preparedUploadCache = typeof WeakMap === 'function' ? new WeakMap() : null;
  const PHOTO_PREPARE_MAX_CONCURRENCY = 2;
  let photoPrepareActive = 0;
  const photoPrepareWaiters = [];
  const acquirePhotoPrepareSlot = () => {
    if (photoPrepareActive < PHOTO_PREPARE_MAX_CONCURRENCY) {
      photoPrepareActive += 1;
      return Promise.resolve();
    }
    return new Promise((resolve) => { photoPrepareWaiters.push(resolve); });
  };
  const releasePhotoPrepareSlot = () => {
    const next = photoPrepareWaiters.shift();
    if (next) next();
    else photoPrepareActive -= 1;
  };
  const runPreparePhotoUpload = async (file) => {
    const originalType = String(file && file.type || 'image/jpeg').toLowerCase();
    if (originalType === 'image/gif') {
      return { filename: file.name || 'upload.gif', mimeType: originalType, base64Data: await readFileAsDataUrl(file), blob: file };
    }
    let image = null;
    let canvas = null;
    try {
      image = await loadImageForUpload(file);
      const width = Number(image.naturalWidth || image.width || 0);
      const height = Number(image.naturalHeight || image.height || 0);
      if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) throw new Error('photo_decode_failed');
      const scale = Math.min(1, PHOTO_UPLOAD_MAX_EDGE / Math.max(width, height));
      const targetWidth = Math.max(1, Math.round(width * scale));
      const targetHeight = Math.max(1, Math.round(height * scale));
      canvas = document.createElement('canvas');
      canvas.width = targetWidth;
      canvas.height = targetHeight;
      const context = canvas.getContext('2d');
      if (!context) throw new Error('photo_canvas_unavailable');
      context.drawImage(image, 0, 0, targetWidth, targetHeight);
      if (image && typeof image.close === 'function') image.close();
      image = null;
      const alphaSafeInput = !/^image\/jpeg$/.test(originalType);
      const hasTransparency = originalType === 'image/png' ? hasTransparentPixels(context, targetWidth, targetHeight) : false;
      let encoded = await canvasToImage(canvas, 'image/webp');
      const webpSupported = Boolean(encoded);
      if (!encoded && !alphaSafeInput) encoded = await canvasToImage(canvas, 'image/jpeg');
      if (!encoded && alphaSafeInput) encoded = await canvasToImage(canvas, 'image/png');
      if (!encoded) throw new Error('photo_encode_failed');
      const encodedBytes = encodedByteLength(encoded);
      if (encoded.mimeType === 'image/png' && webpSupported && encodedBytes > PHOTO_UPLOAD_PNG_MAX_BYTES) {
        const webpEncoded = await canvasToImage(canvas, 'image/webp');
        if (webpEncoded) encoded = webpEncoded;
      }
      const canReuseOriginal = scale === 1
        && file.size > 0
        && file.size <= encodedBytes
        && /^image\/(?:jpeg|png|webp)$/.test(originalType)
        && (originalType !== 'image/png' || (file.size <= PHOTO_UPLOAD_PNG_MAX_BYTES && hasTransparency));
      const extension = encoded.mimeType === 'image/webp' ? 'webp' : encoded.mimeType === 'image/png' ? 'png' : 'jpg';
      const safeName = String(file.name || 'upload').replace(/\.[A-Za-z0-9]+$/, '') || 'upload';
      const upload = canReuseOriginal
        ? { filename: file.name || 'upload', mimeType: originalType, base64Data: await readFileAsDataUrl(file), blob: file }
        : { filename: safeName + '.' + extension, mimeType: encoded.mimeType, base64Data: encoded.dataUrl, blob: encoded.blob || null };
      checkFacesForUpload(canvas).then((facePrivacy) => { upload.facePrivacy = facePrivacy; }).catch(() => undefined);
      return upload;
    } catch (_) {
      return {
        filename: file.name || 'upload.jpg', mimeType: file.type || 'image/jpeg', base64Data: await readFileAsDataUrl(file), blob: file,
        facePrivacy: { detector: 'server_async_face_privacy', status: 'pending', faceCount: 0, error: 'photo_canvas_fallback' },
      };
    } finally {
      if (image && typeof image.close === 'function') image.close();
      if (canvas) { canvas.width = 1; canvas.height = 1; }
    }
  };
  const preparePhotoUpload = (file) => {
    const schedule = () => acquirePhotoPrepareSlot()
      .then(() => runPreparePhotoUpload(file))
      .finally(() => { releasePhotoPrepareSlot(); });
    if (preparedUploadCache && file && typeof file === 'object') {
      const cached = preparedUploadCache.get(file);
      if (cached) return cached;
      const task = schedule().catch((error) => {
        preparedUploadCache.delete(file);
        throw error;
      });
      preparedUploadCache.set(file, task);
      return task;
    }
    return schedule();
  };
`;
