export const GALLERY_DISPLAY_MAX_EDGE = 1600;
export const GALLERY_WEBP_QUALITY = 0.82;
export const ADMIN_UPLOAD_CONCURRENCY = 2;

export type ScaledDimensions = {
  width: number;
  height: number;
  resized: boolean;
};

/**
 * Calculates target dimensions preserving aspect ratio without ever upscaling.
 */
export function calculateScaledDimensions(
  width: number,
  height: number,
  maxEdge: number = GALLERY_DISPLAY_MAX_EDGE
): ScaledDimensions {
  if (width <= 0 || height <= 0 || maxEdge <= 0) {
    return { width: Math.max(0, width), height: Math.max(0, height), resized: false };
  }

  const longestEdge = Math.max(width, height);
  if (longestEdge <= maxEdge) {
    return { width: Math.round(width), height: Math.round(height), resized: false };
  }

  const scale = maxEdge / longestEdge;
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
    resized: true,
  };
}

/**
 * Determines whether the optimized image should replace the original file
 * before upload. Always prefers the smaller file when dimensions are equal.
 */
export function shouldUseOptimizedImage(
  originalBytes: number,
  optimizedBytes: number,
  wasResized: boolean
): boolean {
  if (optimizedBytes <= 0) return false;
  if (optimizedBytes < originalBytes) return true;
  if (wasResized && optimizedBytes <= originalBytes * 1.02) return true;
  return false;
}

export type OptimizedImageResult = {
  file: File;
  originalBytes: number;
  optimizedBytes: number;
  width: number;
  height: number;
  wasOptimized: boolean;
  wasResized: boolean;
};

type DecodedSource = {
  source: CanvasImageSource;
  width: number;
  height: number;
  cleanup: () => void;
};

async function decodeImage(file: File): Promise<DecodedSource> {
  if (typeof createImageBitmap === 'function') {
    const bitmap = await createImageBitmap(file);
    return {
      source: bitmap,
      width: bitmap.width,
      height: bitmap.height,
      cleanup: () => bitmap.close(),
    };
  }

  const url = URL.createObjectURL(file);
  return new Promise<DecodedSource>((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      resolve({
        source: img,
        width: img.naturalWidth,
        height: img.naturalHeight,
        cleanup: () => URL.revokeObjectURL(url),
      });
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Could not decode image for optimization.'));
    };
    img.src = url;
  });
}

function canvasToBlob(
  canvas: HTMLCanvasElement,
  mimeType: string,
  quality: number
): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), mimeType, quality);
  });
}

function buildOptimizedFilename(originalName: string, mimeType: string): string {
  const base = originalName.replace(/\.[^.]+$/, '').trim() || 'photograph';
  const ext = mimeType === 'image/webp' ? 'webp' : mimeType === 'image/png' ? 'png' : 'jpg';
  return `${base}.${ext}`;
}

/**
 * Optimizes an image client-side for fast public gallery delivery:
 * - Preserves aspect ratio and never upscales.
 * - Caps longest edge at GALLERY_DISPLAY_MAX_EDGE (1600px).
 * - Encodes as WebP (~82% quality) for crisp detail at a fraction of the size.
 * - Falls back cleanly to the original file if optimization does not help or fails.
 */
export async function optimizeImageForGallery(
  file: File,
  options?: { maxEdge?: number; quality?: number }
): Promise<OptimizedImageResult> {
  const maxEdge = options?.maxEdge ?? GALLERY_DISPLAY_MAX_EDGE;
  const quality = options?.quality ?? GALLERY_WEBP_QUALITY;

  const fallbackResult: OptimizedImageResult = {
    file,
    originalBytes: file.size,
    optimizedBytes: file.size,
    width: 0,
    height: 0,
    wasOptimized: false,
    wasResized: false,
  };

  if (typeof document === 'undefined') {
    return fallbackResult;
  }

  let decoded: DecodedSource | null = null;
  try {
    decoded = await decodeImage(file);
    const scaled = calculateScaledDimensions(decoded.width, decoded.height, maxEdge);

    // Skip re-encoding if already a compact WebP within target dimensions
    if (!scaled.resized && file.type === 'image/webp' && file.size <= 350 * 1024) {
      return {
        file,
        originalBytes: file.size,
        optimizedBytes: file.size,
        width: decoded.width,
        height: decoded.height,
        wasOptimized: false,
        wasResized: false,
      };
    }

    const canvas = document.createElement('canvas');
    canvas.width = scaled.width;
    canvas.height = scaled.height;

    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return {
        ...fallbackResult,
        width: decoded.width,
        height: decoded.height,
      };
    }

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(decoded.source, 0, 0, scaled.width, scaled.height);

    // Prefer WebP; fall back to JPEG if browser lacks WebP encoding
    let blob = await canvasToBlob(canvas, 'image/webp', quality);
    let outputType = 'image/webp';
    if (!blob || blob.type !== 'image/webp') {
      blob = await canvasToBlob(canvas, 'image/jpeg', quality);
      outputType = 'image/jpeg';
    }

    if (!blob || !shouldUseOptimizedImage(file.size, blob.size, scaled.resized)) {
      return {
        ...fallbackResult,
        width: decoded.width,
        height: decoded.height,
      };
    }

    const optimizedFile = new File(
      [blob],
      buildOptimizedFilename(file.name, outputType),
      { type: outputType, lastModified: file.lastModified }
    );

    return {
      file: optimizedFile,
      originalBytes: file.size,
      optimizedBytes: optimizedFile.size,
      width: scaled.width,
      height: scaled.height,
      wasOptimized: true,
      wasResized: scaled.resized,
    };
  } catch {
    return fallbackResult;
  } finally {
    decoded?.cleanup();
  }
}

/**
 * Runs an async task across items with bounded concurrency to keep the UI responsive.
 */
export async function runWithConcurrency<T>(
  items: T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<void>
): Promise<void> {
  const limit = Math.max(1, Math.min(concurrency, items.length));
  let nextIndex = 0;

  const runners = Array.from({ length: limit }, async () => {
    while (nextIndex < items.length) {
      const currentIndex = nextIndex;
      nextIndex += 1;
      await worker(items[currentIndex], currentIndex);
    }
  });

  await Promise.all(runners);
}
