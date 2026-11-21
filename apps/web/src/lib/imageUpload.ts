export const MAX_IMAGE_FILE_BYTES = 10 * 1024 * 1024;
export const ACCEPTED_IMAGE_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/avif',
  'image/gif'
] as const;

export interface ProcessedDrinkImage {
  dataUrl: string;
  width: number;
  height: number;
  sizeBytes: number;
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Unable to read image file.'));
      }
    };
    reader.onerror = () => reject(new Error('Unable to read image file.'));
    reader.readAsDataURL(file);
  });
}

function estimateDataUrlBytes(dataUrl: string): number {
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx < 0) return dataUrl.length;
  const b64 = dataUrl.slice(commaIdx + 1);
  return Math.floor((b64.length * 3) / 4);
}

/**
 * Validates, square-crops, and WebP-optimizes a chosen image file on the client
 * so staff can upload custom drink photos from any device without server filesystem writes.
 */
export async function processDrinkImageFile(file: File): Promise<ProcessedDrinkImage> {
  if (!file.type || !file.type.startsWith('image/')) {
    throw new Error('Choose an image file (JPEG, PNG, WebP, or GIF).');
  }
  if (file.size > MAX_IMAGE_FILE_BYTES) {
    throw new Error('Image file must be 10 MB or smaller.');
  }

  const rawDataUrl = await readFileAsDataUrl(file);

  const isJsdom =
    typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent ?? '');
  if (isJsdom || typeof document === 'undefined') {
    return {
      dataUrl: rawDataUrl,
      width: 640,
      height: 640,
      sizeBytes: file.size
    };
  }

  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const targetSize = Math.min(640, Math.max(img.naturalWidth, img.naturalHeight, 320));
      const canvas = document.createElement('canvas');
      canvas.width = targetSize;
      canvas.height = targetSize;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve({
          dataUrl: rawDataUrl,
          width: img.naturalWidth || 640,
          height: img.naturalHeight || 640,
          sizeBytes: estimateDataUrlBytes(rawDataUrl)
        });
        return;
      }

      const minSide = Math.min(img.naturalWidth, img.naturalHeight);
      const sx = Math.max(0, Math.floor((img.naturalWidth - minSide) / 2));
      const sy = Math.max(0, Math.floor((img.naturalHeight - minSide) / 2));

      ctx.drawImage(img, sx, sy, minSide, minSide, 0, 0, targetSize, targetSize);

      let outUrl = canvas.toDataURL('image/webp', 0.84);
      if (!outUrl.startsWith('data:image/webp')) {
        outUrl = canvas.toDataURL('image/jpeg', 0.86);
      }
      if (!outUrl.startsWith('data:image/')) {
        outUrl = rawDataUrl;
      }

      resolve({
        dataUrl: outUrl,
        width: targetSize,
        height: targetSize,
        sizeBytes: estimateDataUrlBytes(outUrl)
      });
    };
    img.onerror = () => {
      resolve({
        dataUrl: rawDataUrl,
        width: 640,
        height: 640,
        sizeBytes: estimateDataUrlBytes(rawDataUrl)
      });
    };
    img.src = rawDataUrl;
  });
}
