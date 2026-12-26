import type { PhotoBlob } from '../types/family';
import { SECURITY_LIMITS } from './validation';

const MAX_DIMENSION = 512;
const COMPRESSION_QUALITY = 0.8;

/**
 * Allowed raster MIME types. Explicitly excludes image/svg+xml to prevent
 * script-bearing SVG uploads from ever being stored or rendered.
 */
const ALLOWED_IMAGE_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/avif',
  'image/bmp',
]);

function generatePhotoId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `photo-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

async function decodeImageToCanvas(
  blob: Blob
): Promise<{ canvas: HTMLCanvasElement; width: number; height: number }> {
  // Prefer createImageBitmap when available for clean off-main-thread decoding
  if (typeof createImageBitmap === 'function') {
    const bitmap = await createImageBitmap(blob);
    try {
      const { targetWidth, targetHeight } = computeScaledDimensions(
        bitmap.width,
        bitmap.height
      );
      const canvas = document.createElement('canvas');
      canvas.width = targetWidth;
      canvas.height = targetHeight;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Unable to initialize image canvas.');
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(bitmap, 0, 0, targetWidth, targetHeight);
      return { canvas, width: targetWidth, height: targetHeight };
    } finally {
      bitmap.close();
    }
  }

  // Fallback for browsers without createImageBitmap
  const objectUrl = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Failed to decode image file.'));
      el.src = objectUrl;
    });
    const { targetWidth, targetHeight } = computeScaledDimensions(
      img.naturalWidth,
      img.naturalHeight
    );
    const canvas = document.createElement('canvas');
    canvas.width = targetWidth;
    canvas.height = targetHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Unable to initialize image canvas.');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, targetWidth, targetHeight);
    return { canvas, width: targetWidth, height: targetHeight };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export function computeScaledDimensions(
  naturalWidth: number,
  naturalHeight: number
): { targetWidth: number; targetHeight: number } {
  if (naturalWidth <= 0 || naturalHeight <= 0) {
    throw new Error('Image has invalid dimensions.');
  }
  const scale = Math.min(1, MAX_DIMENSION / naturalWidth, MAX_DIMENSION / naturalHeight);
  return {
    targetWidth: Math.max(1, Math.round(naturalWidth * scale)),
    targetHeight: Math.max(1, Math.round(naturalHeight * scale)),
  };
}

function canvasToBlob(
  canvas: HTMLCanvasElement,
  mimeType: 'image/webp' | 'image/jpeg',
  quality: number
): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), mimeType, quality);
  });
}

/**
 * Validates, resizes (max 512x512 px), and re-encodes an uploaded or imported
 * raster image into WebP (fallback JPEG, quality 0.8).
 * Re-encoding through canvas also strips embedded metadata/EXIF and neutralizes
 * polyglot payloads.
 */
export async function processImageFile(
  fileOrBlob: File | Blob,
  preferredId?: string
): Promise<PhotoBlob> {
  if (fileOrBlob.size === 0) {
    throw new Error('Image file is empty.');
  }
  if (fileOrBlob.size > SECURITY_LIMITS.MAX_PHOTO_RAW_BYTES) {
    throw new Error('Image file is too large (maximum 15 MB).');
  }

  if (fileOrBlob.type && !ALLOWED_IMAGE_MIME_TYPES.has(fileOrBlob.type.toLowerCase())) {
    throw new Error(
      'Unsupported image format. Please use JPEG, PNG, WebP, GIF, or AVIF.'
    );
  }

  const { canvas, width, height } = await decodeImageToCanvas(fileOrBlob);

  // Try WebP first, fall back to JPEG if browser encodes PNG/null instead
  let encoded = await canvasToBlob(canvas, 'image/webp', COMPRESSION_QUALITY);
  let mimeType: 'image/webp' | 'image/jpeg' = 'image/webp';

  if (!encoded || encoded.type !== 'image/webp') {
    encoded = await canvasToBlob(canvas, 'image/jpeg', COMPRESSION_QUALITY);
    mimeType = 'image/jpeg';
  }

  if (!encoded) {
    throw new Error('Unable to compress image.');
  }

  return {
    id: preferredId ?? generatePhotoId(),
    blob: encoded,
    mimeType,
    width,
    height,
  };
}

export function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Failed to encode image as data URL.'));
      }
    };
    reader.onerror = () => reject(new Error('Failed to read image blob.'));
    reader.readAsDataURL(blob);
  });
}

export function getPhotoExtension(mimeType: 'image/webp' | 'image/jpeg'): 'webp' | 'jpg' {
  return mimeType === 'image/webp' ? 'webp' : 'jpg';
}
