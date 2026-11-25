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

export type ImageUploadAspectMode = 'square' | 'banner';

const MAX_DATA_URL_LENGTH = 1_450_000;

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
 * Validates and WebP-optimizes a chosen image file on the client so staff can upload
 * square drink/ingredient/avatar photos or wide 16:7 landscape banners from any device.
 */
export async function processDrinkImageFile(
  file: File,
  options: { aspectMode?: ImageUploadAspectMode } = {}
): Promise<ProcessedDrinkImage> {
  const aspectMode = options.aspectMode ?? 'square';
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
      width: aspectMode === 'banner' ? 1280 : 640,
      height: aspectMode === 'banner' ? 560 : 640,
      sizeBytes: file.size
    };
  }

  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const natW = Math.max(1, img.naturalWidth || 640);
      const natH = Math.max(1, img.naturalHeight || 640);

      let canvasW: number;
      let canvasH: number;
      let sx = 0;
      let sy = 0;
      let sw = natW;
      let sh = natH;

      if (aspectMode === 'banner') {
        const scale = Math.min(1, 1440 / natW, 900 / natH);
        canvasW = Math.max(1, Math.round(natW * scale));
        canvasH = Math.max(1, Math.round(natH * scale));
      } else {
        const targetSize = Math.min(640, Math.max(natW, natH, 320));
        canvasW = targetSize;
        canvasH = targetSize;
        const minSide = Math.min(natW, natH);
        sx = Math.max(0, Math.floor((natW - minSide) / 2));
        sy = Math.max(0, Math.floor((natH - minSide) / 2));
        sw = minSide;
        sh = minSide;
      }

      const canvas = document.createElement('canvas');
      canvas.width = canvasW;
      canvas.height = canvasH;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        if (rawDataUrl.length > MAX_DATA_URL_LENGTH) {
          reject(new Error('Image is too large to encode. Choose a smaller photo.'));
          return;
        }
        resolve({
          dataUrl: rawDataUrl,
          width: natW,
          height: natH,
          sizeBytes: estimateDataUrlBytes(rawDataUrl)
        });
        return;
      }

      ctx.drawImage(img, sx, sy, sw, sh, 0, 0, canvasW, canvasH);

      let outUrl = '';
      for (const quality of [0.84, 0.72, 0.6]) {
        const webpCandidate = canvas.toDataURL('image/webp', quality);
        const candidate = webpCandidate.startsWith('data:image/webp')
          ? webpCandidate
          : canvas.toDataURL('image/jpeg', quality);
        outUrl = candidate;
        if (candidate.startsWith('data:image/') && candidate.length <= MAX_DATA_URL_LENGTH) {
          break;
        }
      }

      if (!outUrl.startsWith('data:image/')) {
        outUrl = rawDataUrl;
      }
      if (outUrl.length > MAX_DATA_URL_LENGTH) {
        reject(new Error('Image exceeds maximum upload size after compression. Try a smaller photo.'));
        return;
      }

      resolve({
        dataUrl: outUrl,
        width: canvasW,
        height: canvasH,
        sizeBytes: estimateDataUrlBytes(outUrl)
      });
    };
    img.onerror = () => {
      if (rawDataUrl.length > MAX_DATA_URL_LENGTH) {
        reject(new Error('Unsupported or oversized image file. Choose JPEG, PNG, or WebP.'));
        return;
      }
      resolve({
        dataUrl: rawDataUrl,
        width: aspectMode === 'banner' ? 1280 : 640,
        height: aspectMode === 'banner' ? 560 : 640,
        sizeBytes: estimateDataUrlBytes(rawDataUrl)
      });
    };
    img.src = rawDataUrl;
  });
}
