import { getDownloadURL, ref, uploadBytes } from 'firebase/storage';
import { storage } from './firebase';

export const MAX_PRODUCT_PHOTOS = 4;
export const MAX_PRODUCT_VARIATIONS = 25;
export const MAX_DATA_URL_LENGTH = 165000;
const ACCEPTED_IMAGE_TYPES = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/webp']);
const MAX_RAW_FILE_BYTES = 20 * 1024 * 1024; // 20 MB

export function validateImageFile(file: File): string | null {
  const mime = file.type.toLowerCase();
  if (!ACCEPTED_IMAGE_TYPES.has(mime)) {
    return `Unsupported file format (${file.name}). Please upload JPG, PNG, or WebP images.`;
  }
  if (file.size > MAX_RAW_FILE_BYTES) {
    return `${file.name} exceeds the 20 MB upload limit.`;
  }
  return null;
}

async function loadImageDimensions(file: File): Promise<{
  width: number;
  height: number;
  drawToCanvas: (ctx: CanvasRenderingContext2D, targetW: number, targetH: number) => void;
  cleanup: () => void;
}> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file);
      return {
        width: bitmap.width,
        height: bitmap.height,
        drawToCanvas: (ctx, targetW, targetH) => {
          ctx.drawImage(bitmap, 0, 0, targetW, targetH);
        },
        cleanup: () => bitmap.close(),
      };
    } catch {
      // Fallback to HTMLImageElement below
    }
  }

  const objectUrl = URL.createObjectURL(file);
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      resolve({
        width: img.naturalWidth || img.width,
        height: img.naturalHeight || img.height,
        drawToCanvas: (ctx, targetW, targetH) => {
          ctx.drawImage(img, 0, 0, targetW, targetH);
        },
        cleanup: () => URL.revokeObjectURL(objectUrl),
      });
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error(`Unable to decode image ${file.name}.`));
    };
    img.src = objectUrl;
  });
}

function canvasToBlob(canvas: HTMLCanvasElement, mimeType: string, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), mimeType, quality);
  });
}

export async function optimizeImageFile(
  file: File,
  options?: { maxDim?: number; maxChars?: number }
): Promise<{ blob: Blob; dataUrl: string }> {
  const validationError = validateImageFile(file);
  if (validationError) {
    throw new Error(validationError);
  }

  const maxChars = options?.maxChars ?? MAX_DATA_URL_LENGTH;
  const initialMaxDim = options?.maxDim ?? 960;
  const loaded = await loadImageDimensions(file);

  try {
    const dimCandidates = [initialMaxDim, 760, 600, 460, 360].filter(
      (dim, idx, arr) => dim <= initialMaxDim && arr.indexOf(dim) === idx
    );
    const qualityCandidates = [0.82, 0.72, 0.62, 0.52, 0.42];

    let bestDataUrl = '';
    let bestCanvas: HTMLCanvasElement | null = null;
    let bestQuality = 0.72;

    for (const maxDim of dimCandidates) {
      const scale = Math.min(1, maxDim / Math.max(loaded.width, loaded.height, 1));
      const targetW = Math.max(1, Math.round(loaded.width * scale));
      const targetH = Math.max(1, Math.round(loaded.height * scale));

      const canvas = document.createElement('canvas');
      canvas.width = targetW;
      canvas.height = targetH;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        throw new Error('Image processing is not supported in this browser.');
      }
      ctx.fillStyle = '#0B1020';
      ctx.fillRect(0, 0, targetW, targetH);
      loaded.drawToCanvas(ctx, targetW, targetH);

      for (const quality of qualityCandidates) {
        const dataUrl = canvas.toDataURL('image/jpeg', quality);
        bestDataUrl = dataUrl;
        bestCanvas = canvas;
        bestQuality = quality;
        if (dataUrl.length <= maxChars) {
          const blob = await canvasToBlob(canvas, 'image/jpeg', quality);
          return {
            blob: blob || new Blob([], { type: 'image/jpeg' }),
            dataUrl,
          };
        }
      }
    }

    if (bestDataUrl.length <= 179000 && bestCanvas) {
      const blob = await canvasToBlob(bestCanvas, 'image/jpeg', bestQuality);
      return {
        blob: blob || new Blob([], { type: 'image/jpeg' }),
        dataUrl: bestDataUrl,
      };
    }

    throw new Error(`Could not compress ${file.name} small enough for listing storage. Please try a smaller photo.`);
  } finally {
    loaded.cleanup();
  }
}

let storageUploadDisabled = false;

export async function uploadProductPhoto(params: {
  file: File;
  userId: string;
  productId: string;
  index: number | string;
}): Promise<string> {
  const { file, userId, productId, index } = params;
  const { blob, dataUrl } = await optimizeImageFile(file);

  if (blob.size > 0 && !storageUploadDisabled) {
    try {
      const objectRef = ref(storage, `products/${userId}/${productId}/photo_${index}_${Date.now()}.jpg`);
      const uploadWithTimeout = Promise.race([
        uploadBytes(objectRef, blob, { contentType: 'image/jpeg' }).then(() => getDownloadURL(objectRef)),
        new Promise<string>((_, reject) => {
          setTimeout(() => reject(new Error('Storage upload timed out')), 2500);
        }),
      ]);
      const downloadUrl = await uploadWithTimeout;
      if (downloadUrl && downloadUrl.startsWith('https://') && downloadUrl.length <= 180000) {
        return downloadUrl;
      }
    } catch {
      // Skip repeated waits for subsequent photos in this session when Storage bucket/rules aren't provisioned
      storageUploadDisabled = true;
    }
  }

  return dataUrl;
}
