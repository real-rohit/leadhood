/** Output sizes per aspect and where the presenter sits in the frame. */
import type { Aspect } from './types';

export const ASPECTS: Aspect[] = ['9:16', '1:1', '16:9'];
export type Quality = 'hd' | 'fullhd';

/** Pixel size of the export. HD is the default: light enough for phones to record in real time. */
export function outputSize(aspect: Aspect, quality: Quality = 'hd'): { width: number; height: number } {
  const short = quality === 'fullhd' ? 1080 : 720;
  const long = quality === 'fullhd' ? 1920 : 1280;
  if (aspect === '9:16') return { width: short, height: long };
  if (aspect === '16:9') return { width: long, height: short };
  return { width: short, height: short };
}

/** Face box as fractions of the frame (Timeline v1 `faceBox`), used for captions and crops. */
export interface FaceBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface PresenterLayout {
  width: number;
  height: number;
  /** Head centre and radius in pixels (the head is ~2 radii wide and ~2.5 radii tall). */
  cx: number;
  cy: number;
  r: number;
  faceBox: FaceBox;
}

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

/**
 * Head size and spot per aspect. 9:16 sits the face in the upper third (captions go low), 1:1 a bit
 * lower, 16:9 keeps a "news anchor" half body in the centre.
 */
export function presenterLayout(aspect: Aspect, width: number, height: number): PresenterLayout {
  let r: number;
  let cy: number;
  if (aspect === '9:16') {
    r = width * 0.2;
    cy = height * 0.36;
  } else if (aspect === '1:1') {
    r = width * 0.16;
    cy = height * 0.4;
  } else {
    r = height * 0.17;
    cy = height * 0.4;
  }
  const cx = width / 2;
  const x0 = clamp01((cx - r * 1.1) / width);
  const y0 = clamp01((cy - r * 1.3) / height);
  const x1 = clamp01((cx + r * 1.1) / width);
  const y1 = clamp01((cy + r * 1.25) / height);
  return { width, height, cx, cy, r, faceBox: { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } };
}
