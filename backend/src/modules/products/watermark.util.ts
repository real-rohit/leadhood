import sharp from 'sharp';

/**
 * Company logo stamped on photos made with AI — and, when onSentPhotos is on, on every photo sent to a
 * customer (stamped at send time, sent-photo-logo.service.ts). Done by us (not the AI) so the logo is exact.
 * The web preview uses the same math (size and margin are % of the photo width).
 */
export const WATERMARK_POSITIONS = ['top-left', 'top-right', 'bottom-left', 'bottom-right', 'center'] as const;
export type WatermarkPosition = (typeof WATERMARK_POSITIONS)[number];
export const WATERMARK_MARGINS = { small: 2, medium: 4, large: 6 } as const;
export type WatermarkMargin = keyof typeof WATERMARK_MARGINS;

export type WatermarkSettings = {
  /** Default for the "Add company logo" tick box. */
  enabled: boolean;
  /** Put the logo on every photo sent to a customer (chat, AI replies, follow-ups), at send time. */
  onSentPhotos: boolean;
  position: WatermarkPosition;
  /** Logo width, % of the photo width (8–30). */
  sizePct: number;
  /** 30–100. */
  opacity: number;
  margin: WatermarkMargin;
};

export const DEFAULT_WATERMARK: WatermarkSettings = {
  enabled: false,
  onSentPhotos: false,
  position: 'bottom-right',
  sizePct: 15,
  opacity: 70,
  margin: 'medium',
};

const clamp = (raw: unknown, min: number, max: number, fallback: number) => {
  const n = Number(raw);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : fallback;
};

/** Settings with defaults filled in; `base` gives the values for missing fields. */
export function resolveWatermark(raw: unknown, base: WatermarkSettings = DEFAULT_WATERMARK): WatermarkSettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return {
    enabled: typeof r.enabled === 'boolean' ? r.enabled : base.enabled,
    onSentPhotos: typeof r.onSentPhotos === 'boolean' ? r.onSentPhotos : base.onSentPhotos,
    position: (WATERMARK_POSITIONS as readonly string[]).includes(String(r.position))
      ? (r.position as WatermarkPosition)
      : base.position,
    sizePct: clamp(r.sizePct, 8, 30, base.sizePct),
    opacity: clamp(r.opacity, 30, 100, base.opacity),
    margin: String(r.margin) in WATERMARK_MARGINS ? (r.margin as WatermarkMargin) : base.margin,
  };
}

/** Top-left corner of the logo on the photo. */
export function watermarkOffset(
  photo: { width: number; height: number },
  logo: { width: number; height: number },
  position: WatermarkPosition,
  margin: WatermarkMargin,
) {
  const m = Math.round((photo.width * WATERMARK_MARGINS[margin]) / 100);
  const left = position.endsWith('left') ? m : position.endsWith('right') ? photo.width - logo.width - m : Math.round((photo.width - logo.width) / 2);
  const top = position.startsWith('top') ? m : position.startsWith('bottom') ? photo.height - logo.height - m : Math.round((photo.height - logo.height) / 2);
  return { left: Math.max(0, left), top: Math.max(0, top) };
}

/** The photo with the logo on it (same format as the photo). */
export async function applyWatermark(photo: Buffer, logo: Buffer, opts: WatermarkSettings): Promise<Buffer> {
  const image = sharp(photo);
  const meta = await image.metadata();
  const width = meta.width || 0;
  const height = meta.height || 0;
  if (!width || !height) return photo;
  const logoWidth = Math.max(16, Math.round((width * opts.sizePct) / 100));
  // Logo resized to fit, never taller than half the photo; transparency applied to its alpha.
  const sized = await sharp(logo)
    .resize({ width: logoWidth, height: Math.round(height / 2), fit: 'inside', withoutEnlargement: false })
    .ensureAlpha()
    .png()
    .toBuffer({ resolveWithObject: true });
  const alpha = opts.opacity / 100;
  const faded =
    alpha >= 1
      ? sized.data
      : await sharp(sized.data)
          .composite([
            {
              input: Buffer.from([255, 255, 255, Math.round(255 * alpha)]),
              raw: { width: 1, height: 1, channels: 4 },
              tile: true,
              blend: 'dest-in',
            },
          ])
          .png()
          .toBuffer();
  const { left, top } = watermarkOffset({ width, height }, sized.info, opts.position, opts.margin);
  const out = image.composite([{ input: faded, left, top }]);
  const format = meta.format === 'jpeg' || meta.format === 'webp' ? meta.format : 'png';
  return out.toFormat(format).toBuffer();
}
