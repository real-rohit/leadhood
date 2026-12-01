import type { Aspect, FaceBox } from './timeline.types.js';

export type RenderQuality = 'preview' | 'final';

/** Output frame size. Final = 1080 on the short side, preview = 480. Always even. */
export function renderSize(
  aspect: Aspect,
  quality: RenderQuality,
): { width: number; height: number } {
  const short = quality === 'final' ? 1080 : 480;
  const long = even((short * 16) / 9);
  if (aspect === '9:16') return { width: short, height: long };
  if (aspect === '16:9') return { width: long, height: short };
  return { width: short, height: short };
}

export function aspectRatio(aspect: Aspect): number {
  return aspect === '9:16' ? 9 / 16 : aspect === '16:9' ? 16 / 9 : 1;
}

export const even = (x: number) => Math.max(2, Math.round(x / 2) * 2);
const clamp = (x: number, lo: number, hi: number) =>
  Math.max(lo, Math.min(hi, x));

export interface CropRect {
  w: number;
  h: number;
  x: number;
  y: number;
}

/** Where the face centre sits in the output frame (share of crop height from the top). */
const FACE_Y_IN_FRAME = 0.4;

/**
 * Largest crop of the source with the target aspect that keeps the face centred.
 * - Wider source than target (16:9 take → 9:16 reel): crop width, x follows the face centre.
 * - Taller source than target: crop height, the face sits a little above the middle (headroom).
 * - No face box: centre crop (slightly high for tall crops, where faces usually are).
 * The face box may be normalized (0–1) or in source pixels (any value > 1).
 */
export function smartCrop(
  srcW: number,
  srcH: number,
  aspect: Aspect,
  face?: FaceBox,
): CropRect {
  const target = aspectRatio(aspect);
  const src = srcW / srcH;
  let w = srcW;
  let h = srcH;
  if (src > target + 1e-3) w = Math.min(srcW, even(srcH * target));
  else if (src < target - 1e-3) h = Math.min(srcH, even(srcW / target));
  w = Math.floor(w / 2) * 2;
  h = Math.floor(h / 2) * 2;

  let cx = srcW / 2;
  let cy = srcH * (h < srcH ? 0.42 : 0.5);
  if (face) {
    const px = Math.max(face.x, face.y, face.w, face.h) > 1;
    const fx = px ? face.x : face.x * srcW;
    const fy = px ? face.y : face.y * srcH;
    const fw = px ? face.w : face.w * srcW;
    const fh = px ? face.h : face.h * srcH;
    cx = fx + fw / 2;
    cy = fy + fh / 2;
  }
  const x = clamp(Math.round(cx - w / 2), 0, srcW - w);
  const y = clamp(
    Math.round(cy - h * (face ? FACE_Y_IN_FRAME : 0.5)),
    0,
    srcH - h,
  );
  return { w, h, x: Math.floor(x / 2) * 2, y: Math.floor(y / 2) * 2 };
}
