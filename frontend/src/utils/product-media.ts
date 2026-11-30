import { env } from '@/config/env.config';
import api from '@/utils/api';

const VIDEO_EXT_RE = /\.(mp4|mov|webm|m4v)(?:\?|#|$)/i;

/** Turn relative `/api/media/file/...` paths into backend-absolute URLs. */
export function resolvePublicMediaUrl(url?: string | null): string | undefined {
  if (!url || typeof url !== 'string') return undefined;
  const trimmed = url.trim();
  if (!trimmed) return undefined;
  if (
    trimmed.startsWith('http://') ||
    trimmed.startsWith('https://') ||
    trimmed.startsWith('data:') ||
    trimmed.startsWith('blob:')
  ) {
    return trimmed;
  }
  const apiUrl = env.NEXT_PUBLIC_API_URL || 'http://localhost:4000/api';
  const apiBase = apiUrl.replace(/\/api\/?$/, '');
  if (trimmed.startsWith('/')) return `${apiBase}${trimmed}`;
  return trimmed;
}

export function isProductVideoUrl(url?: string | null): boolean {
  if (!url || typeof url !== 'string') return false;
  return VIDEO_EXT_RE.test(url.trim());
}

/** Prefer first photo for list thumbnails; fall back to any URL. */
export function productThumbnailUrl(
  images?: string[] | null,
  videos?: string[] | null,
): string | undefined {
  const photo = (images || []).find((u) => u && !isProductVideoUrl(u));
  return resolvePublicMediaUrl(photo || images?.[0] || videos?.[0]);
}

export type ProductMediaItem = { type: 'image' | 'video'; url: string };

export function collectProductMedia(
  images?: string[] | null,
  videos?: string[] | null,
): ProductMediaItem[] {
  const seen = new Set<string>();
  const out: ProductMediaItem[] = [];
  const push = (raw: string, forceVideo = false) => {
    const url = resolvePublicMediaUrl(raw);
    if (!url || seen.has(url)) return;
    seen.add(url);
    out.push({
      type: forceVideo || isProductVideoUrl(url) ? 'video' : 'image',
      url,
    });
  };
  for (const item of images || []) {
    if (typeof item === 'string' && item.trim()) push(item);
  }
  for (const item of videos || []) {
    if (typeof item === 'string' && item.trim()) push(item, true);
  }
  return out;
}

/** Same limits the backend enforces (product-media-upload.util.ts). */
export const MAX_PRODUCT_IMAGE_MB = 20;
export const MAX_PRODUCT_VIDEO_MB = 100;
export const PRODUCT_MEDIA_ACCEPT = 'image/*,video/*';

export function productFileKind(file: File): 'image' | 'video' | null {
  const mime = (file.type || '').toLowerCase();
  if (mime.startsWith('image/')) return 'image';
  if (mime.startsWith('video/')) return 'video';
  if (/\.(mp4|mov|webm|m4v)$/i.test(file.name)) return 'video';
  if (/\.(jpe?g|png|webp|gif|heic|heif)$/i.test(file.name)) return 'image';
  return null;
}

/** Why this file can't be uploaded, or null when it's fine. */
export function productFileError(file: File): string | null {
  const kind = productFileKind(file);
  if (!kind) return `${file.name}: only photos and videos can be uploaded`;
  const maxMb = kind === 'video' ? MAX_PRODUCT_VIDEO_MB : MAX_PRODUCT_IMAGE_MB;
  if (file.size > maxMb * 1024 * 1024) {
    return `${file.name}: ${kind === 'video' ? 'video' : 'photo'} is larger than ${maxMb} MB`;
  }
  return null;
}

/** Photos are resized to this longest side before upload (enough for zoom and AI photos). */
export const UPLOAD_PHOTO_MAX_SIDE = 2560;
/** Photos already this small (and within the max side) are sent as they are. */
const UPLOAD_PHOTO_KEEP_BYTES = 1.5 * 1024 * 1024;
const UPLOAD_JPEG_QUALITY = 0.86;

function canvasToBlob(canvas: HTMLCanvasElement, type: string, quality?: number): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, type, quality));
}

function hasTransparentPixel(ctx: CanvasRenderingContext2D, width: number, height: number): boolean {
  const data = ctx.getImageData(0, 0, width, height).data;
  for (let i = 3; i < data.length; i += 4) if (data[i] < 255) return true;
  return false;
}

/**
 * Shrink a big photo in the browser: longest side ≤ 2560 px, JPEG (PNG kept only when it has
 * see-through parts). A 10 MB PNG usually becomes ~1 MB. Videos, GIFs, small photos and photos
 * the browser can't read (e.g. HEIC outside Safari) are returned unchanged.
 */
export async function compressPhotoForUpload(file: File): Promise<File> {
  if (productFileKind(file) !== 'image') return file;
  const mime = (file.type || '').toLowerCase();
  if (mime === 'image/gif' || mime === 'image/svg+xml') return file;
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    return file;
  }
  try {
    const longest = Math.max(bitmap.width, bitmap.height);
    if (file.size <= UPLOAD_PHOTO_KEEP_BYTES && longest <= UPLOAD_PHOTO_MAX_SIDE) return file;
    const scale = Math.min(1, UPLOAD_PHOTO_MAX_SIDE / longest);
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return file;
    ctx.drawImage(bitmap, 0, 0, width, height);
    const keepPng = mime === 'image/png' && hasTransparentPixel(ctx, width, height);
    let blob: Blob | null;
    if (keepPng) {
      blob = await canvasToBlob(canvas, 'image/png');
    } else {
      // JPEG has no see-through parts: paint white behind the photo first.
      ctx.globalCompositeOperation = 'destination-over';
      // eslint-disable-next-line no-restricted-syntax -- pixel fill baked into the JPEG, not a UI color
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, width, height);
      blob = await canvasToBlob(canvas, 'image/jpeg', UPLOAD_JPEG_QUALITY);
    }
    if (!blob || blob.size >= file.size) return file;
    const type = keepPng ? 'image/png' : 'image/jpeg';
    const name = keepPng ? file.name : file.name.replace(/\.[^.]+$/, '') + '.jpg';
    return new File([blob], name, { type, lastModified: file.lastModified });
  } finally {
    bitmap.close();
  }
}

export type ProductUploadStage = 'preparing' | 'uploading' | 'saving';

export type ProductUploadProgress = {
  index: number;
  total: number;
  fileName: string;
  /** 0–100 for the current file's bytes. */
  percent: number;
  stage: ProductUploadStage;
  /** Bytes sent / to send for the current file (after compression). */
  loadedBytes: number;
  totalBytes: number;
};

function formatMb(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(bytes < 10 * 1024 * 1024 ? 1 : 0)} MB`;
}

/** One line for the progress bar, e.g. "Uploading 2 of 5 · photo.jpg · 0.8 / 1.4 MB". */
export function productUploadProgressLabel(p: ProductUploadProgress): string {
  const head = `${p.index + 1} of ${p.total} · ${p.fileName}`;
  if (p.stage === 'preparing') return `Preparing ${head}`;
  if (p.stage === 'saving') return `Saving ${head}`;
  return `Uploading ${head} · ${formatMb(p.loadedBytes)} / ${formatMb(p.totalBytes)}`;
}

/** Readable reason a request failed (server message when there is one). */
function uploadErrorMessage(err: any): string {
  const message = err?.response?.data?.message;
  if (Array.isArray(message)) return message.join(', ');
  if (typeof message === 'string' && message) return message;
  if (err?.code === 'ERR_NETWORK') return 'connection lost while uploading, please try again';
  return err?.message || 'upload failed';
}

/** Photo type + labels for an upload (backend product-media-settings.util.ts). Omit for product photos. */
export type ProductMediaLabels = {
  kind?: string;
  tags?: string[];
  caption?: string;
  aiGenerated?: boolean;
};

/**
 * Upload files one at a time, photos compressed first, each sent as raw bytes
 * (POST /media/upload-file). Failed files are reported, the rest still upload.
 */
export async function uploadProductFiles(
  productId: string,
  files: File[],
  onProgress?: (p: ProductUploadProgress) => void,
  labels: ProductMediaLabels = {},
): Promise<{ uploaded: number; failed: string[] }> {
  let uploaded = 0;
  const failed: string[] = [];
  for (let index = 0; index < files.length; index++) {
    const original = files[index];
    const invalid = productFileError(original);
    if (invalid) {
      failed.push(invalid);
      continue;
    }
    const report = (stage: ProductUploadStage, loadedBytes: number, totalBytes: number) =>
      onProgress?.({
        index,
        total: files.length,
        fileName: original.name,
        stage,
        loadedBytes,
        totalBytes,
        percent: totalBytes ? Math.min(100, Math.round((loadedBytes / totalBytes) * 100)) : 0,
      });
    report('preparing', 0, original.size);
    try {
      const file = await compressPhotoForUpload(original);
      report('uploading', 0, file.size);
      await api.post('/media/upload-file', file, {
        params: {
          productId,
          fileName: file.name,
          mimeType:
            file.type ||
            (productFileKind(file) === 'video' ? 'video/mp4' : 'image/jpeg'),
          kind: labels.kind,
          tags: labels.tags?.length ? labels.tags : undefined,
          caption: labels.caption || undefined,
          aiGenerated: labels.aiGenerated ? 'true' : undefined,
        },
        paramsSerializer: { indexes: null },
        headers: { 'Content-Type': 'application/octet-stream' },
        // Big videos on slow connections: no client-side cut-off.
        timeout: 0,
        onUploadProgress: (e: { loaded: number; total?: number }) => {
          const total = e.total || file.size;
          report(e.loaded >= total ? 'saving' : 'uploading', Math.min(e.loaded, total), total);
        },
      });
      uploaded++;
    } catch (err: any) {
      failed.push(`${original.name}: ${uploadErrorMessage(err)}`);
    }
  }
  return { uploaded, failed };
}

/** A photo type of the org (AI Orchestration → Product photos). */
export type ProductMediaKind = {
  key: string;
  label: string;
  description: string;
  scenes: string[];
  aiCanSend: boolean;
};

export type AiGeneratedDisclosure = 'caption_and_message' | 'caption' | 'off';

export type ProductMediaSettings = {
  kinds: ProductMediaKind[];
  aiGeneratedDisclosure: AiGeneratedDisclosure;
  aiGeneratedLabel: string;
  maxPhotosPerReply: number;
  generationStyle?: string;
  /** Org lets owner/admin make photos with AI. */
  aiGenerationEnabled: boolean;
  /** Company logo on photos made with AI. */
  watermark: WatermarkSettings;
  /** Business Identity logo (relative /api/media/file/... or absolute), null when none. */
  companyLogoUrl?: string | null;
};

export type WatermarkPosition = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right' | 'center';
export type WatermarkSettings = {
  /** Default for the "Add company logo" tick box. */
  enabled: boolean;
  /** Logo on every photo sent to a customer, added at send time. */
  onSentPhotos: boolean;
  position: WatermarkPosition;
  /** Logo width, % of the photo width (8–30). */
  sizePct: number;
  /** 30–100. */
  opacity: number;
  margin: 'small' | 'medium' | 'large';
};

/** Same values as the server (watermark.util.ts) so the preview matches the photo. */
export const WATERMARK_MARGIN_PCT = { small: 2, medium: 4, large: 6 } as const;
export const DEFAULT_WATERMARK: WatermarkSettings = {
  enabled: false,
  onSentPhotos: false,
  position: 'bottom-right',
  sizePct: 15,
  opacity: 70,
  margin: 'medium',
};

/** One photo/video of a product as GET /media/product/:id returns it. */
export type ProductMediaEntry = {
  id: string | null;
  url: string;
  kind: string;
  mediaType: 'image' | 'video';
  tags: string[];
  caption: string | null;
  aiGenerated: boolean;
  isCover: boolean;
  position: number;
};

export const PRIMARY_MEDIA_KIND = 'product';
export const PRODUCT_MEDIA_SETTINGS_KEY = ['product-media-settings'] as const;
export const productMediaListKey = (productId: string) => ['product-media', productId] as const;
