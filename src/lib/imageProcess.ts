export interface ProcessedImage {
  fullBytes: Uint8Array;
  fullMime: string;
  thumbBytes: Uint8Array;
  thumbMime: string;
  width: number;
  height: number;
  strippedExif: boolean;
  compressed: boolean;
}

let cachedWebpSupport: boolean | null = null;

function supportsWebpEncode(): boolean {
  if (cachedWebpSupport !== null) return cachedWebpSupport;
  try {
    const c = document.createElement('canvas');
    c.width = 2;
    c.height = 2;
    cachedWebpSupport = c.toDataURL('image/webp').startsWith('data:image/webp');
  } catch {
    cachedWebpSupport = false;
  }
  return cachedWebpSupport;
}

function canvasToBytes(canvas: HTMLCanvasElement, mime: string, quality: number): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) return reject(new Error('ไม่สามารถแปลงภาพได้'));
        blob.arrayBuffer().then((buf) => resolve(new Uint8Array(buf)), reject);
      },
      mime,
      quality
    );
  });
}

async function loadImageElement(file: File): Promise<{ width: number; height: number; draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void; cleanup: () => void }> {
  const url = URL.createObjectURL(file);
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      resolve({
        width: img.naturalWidth || img.width,
        height: img.naturalHeight || img.height,
        draw: (ctx, w, h) => ctx.drawImage(img, 0, 0, w, h),
        cleanup: () => URL.revokeObjectURL(url),
      });
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('ไม่สามารถอ่านไฟล์ภาพนี้ได้'));
    };
    img.src = url;
  });
}

export async function processImageForUpload(
  file: File,
  options: { compressWebp: boolean; stripExif: boolean }
): Promise<ProcessedImage> {
  const img = await loadImageElement(file);
  try {
    const { width, height } = img;
    const canWebp = supportsWebpEncode();

    // 1. Always create lightweight thumbnail (max 480px)
    const maxThumb = 480;
    const thumbScale = Math.min(1, maxThumb / Math.max(width, height));
    const tw = Math.max(1, Math.round(width * thumbScale));
    const th = Math.max(1, Math.round(height * thumbScale));
    const thumbCanvas = document.createElement('canvas');
    thumbCanvas.width = tw;
    thumbCanvas.height = th;
    const tCtx = thumbCanvas.getContext('2d');
    if (!tCtx) throw new Error('Canvas ไม่พร้อมใช้งาน');
    img.draw(tCtx, tw, th);
    const thumbMime = canWebp ? 'image/webp' : 'image/jpeg';
    const thumbBytes = await canvasToBytes(thumbCanvas, thumbMime, 0.8);

    // 2. Full image
    let fullBytes: Uint8Array;
    let fullMime = file.type || 'image/jpeg';
    let finalW = width;
    let finalH = height;
    let strippedExif = false;
    let compressed = false;

    if (options.compressWebp) {
      const maxDim = 2400;
      const scale = Math.min(1, maxDim / Math.max(width, height));
      finalW = Math.max(1, Math.round(width * scale));
      finalH = Math.max(1, Math.round(height * scale));
      const fullCanvas = document.createElement('canvas');
      fullCanvas.width = finalW;
      fullCanvas.height = finalH;
      const fCtx = fullCanvas.getContext('2d');
      if (!fCtx) throw new Error('Canvas ไม่พร้อมใช้งาน');
      img.draw(fCtx, finalW, finalH);
      fullMime = canWebp ? 'image/webp' : 'image/jpeg';
      fullBytes = await canvasToBytes(fullCanvas, fullMime, canWebp ? 0.84 : 0.86);
      strippedExif = true;
      compressed = true;
    } else if (options.stripExif) {
      // Re-encode at full resolution to cleanly strip EXIF/GPS metadata
      const fullCanvas = document.createElement('canvas');
      fullCanvas.width = width;
      fullCanvas.height = height;
      const fCtx = fullCanvas.getContext('2d');
      if (!fCtx) throw new Error('Canvas ไม่พร้อมใช้งาน');
      img.draw(fCtx, width, height);
      const keepPng = file.type === 'image/png';
      fullMime = keepPng ? 'image/png' : 'image/jpeg';
      fullBytes = await canvasToBytes(fullCanvas, fullMime, keepPng ? 1 : 0.95);
      strippedExif = true;
      compressed = false;
    } else {
      fullBytes = new Uint8Array(await file.arrayBuffer());
      strippedExif = false;
      compressed = false;
    }

    return {
      fullBytes,
      fullMime,
      thumbBytes,
      thumbMime,
      width: finalW,
      height: finalH,
      strippedExif,
      compressed,
    };
  } finally {
    img.cleanup();
  }
}
