/* eslint-disable no-restricted-syntax -- avatar artwork colours painted into the video, not Leadhood UI */
/**
 * "Make my avatar": a selfie animated as a 2.5D puppet on Canvas 2D. The jaw below the mouth slides
 * down over a drawn mouth opening, eyelids close with skin sampled from the photo, and the whole head
 * sways from the neck. CPU only. A photo-real face (LivePortrait / MuseTalk) is a later, optional GPU
 * provider (see docs/video-studio/avatar-research.md).
 */
import type { AvatarFrame } from '../core/types';
import type { PresenterLayout } from '../core/layout';
import type { AvatarRenderer } from './types';

export interface Point {
  x: number;
  y: number;
}

/** Face points in image pixels. */
export interface FaceLandmarks {
  leftEye: Point;
  rightEye: Point;
  /** Centre of the closed mouth (between the lips). */
  mouth: Point;
  mouthWidth: number;
}

const MOUTH_INSIDE = '#2E1013';
const TEETH = '#F4EFE6';
const LASH = 'rgba(20, 12, 8, 0.85)';

/** Rough points from three clicks (eyes, mouth) when the landmark model can't load. */
export function landmarksFromClicks(leftEye: Point, rightEye: Point, mouth: Point): FaceLandmarks {
  const eyeDist = Math.hypot(rightEye.x - leftEye.x, rightEye.y - leftEye.y);
  return { leftEye, rightEye, mouth, mouthWidth: eyeDist * 0.8 };
}

const MEDIAPIPE_VERSION = '1.2.2';
const MEDIAPIPE_BASE = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MEDIAPIPE_VERSION}`;
const FACE_MODEL = 'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task';

interface MpLandmark {
  x: number;
  y: number;
}

/**
 * Finds eyes and mouth with MediaPipe Face Landmarker (Apache-2.0), loaded at run time from jsDelivr
 * so it adds nothing to the app bundle. Returns null when there is no face or the model can't load.
 */
export async function detectFaceLandmarks(img: HTMLImageElement): Promise<FaceLandmarks | null> {
  try {
    const vision = await import(/* webpackIgnore: true */ `${MEDIAPIPE_BASE}/vision_bundle.mjs`);
    const fileset = await vision.FilesetResolver.forVisionTasks(`${MEDIAPIPE_BASE}/wasm`);
    const lm = await vision.FaceLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: FACE_MODEL },
      runningMode: 'IMAGE',
      numFaces: 1,
    });
    const res = lm.detect(img);
    lm.close();
    const pts: MpLandmark[] | undefined = res.faceLandmarks?.[0];
    if (!pts) return null;
    const W = img.naturalWidth;
    const H = img.naturalHeight;
    const p = (i: number): Point => ({ x: pts[i].x * W, y: pts[i].y * H });
    const mid = (a: Point, b: Point): Point => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
    // Image-left eye (subject's right): 33/133; image-right eye: 362/263; mouth corners 61/291; lips 13/14.
    const leftEye = mid(p(33), p(133));
    const rightEye = mid(p(362), p(263));
    const cornerL = p(61);
    const cornerR = p(291);
    const mouth = mid(p(13), p(14));
    return { leftEye, rightEye, mouth, mouthWidth: Math.hypot(cornerR.x - cornerL.x, cornerR.y - cornerL.y) };
  } catch {
    return null;
  }
}

function averageColor(ctx: CanvasRenderingContext2D, x: number, y: number, size: number): string {
  const s = Math.max(2, Math.round(size));
  const d = ctx.getImageData(Math.round(x - s / 2), Math.round(y - s / 2), s, s).data;
  let r = 0;
  let g = 0;
  let b = 0;
  const n = d.length / 4;
  for (let i = 0; i < d.length; i += 4) {
    r += d[i];
    g += d[i + 1];
    b += d[i + 2];
  }
  return `rgb(${Math.round(r / n)}, ${Math.round(g / n)}, ${Math.round(b / n)})`;
}

export class PhotoAvatarRenderer implements AvatarRenderer {
  readonly kind = 'photo' as const;
  private img: HTMLImageElement | null = null;
  private jaw: HTMLCanvasElement | null = null;
  private jawBox = { x: 0, y: 0, w: 0, h: 0 };
  private lidColor: [string, string] = ['#000', '#000'];
  private eyeDist = 1;

  constructor(
    private readonly src: string,
    private readonly lm: FaceLandmarks,
  ) {}

  async load(): Promise<void> {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.src = this.src;
    await img.decode();
    this.img = img;
    const { leftEye, rightEye, mouth } = this.lm;
    this.eyeDist = Math.hypot(rightEye.x - leftEye.x, rightEye.y - leftEye.y);
    const work = document.createElement('canvas');
    work.width = img.naturalWidth;
    work.height = img.naturalHeight;
    const wctx = work.getContext('2d', { willReadFrequently: true })!;
    wctx.drawImage(img, 0, 0);
    const lidAbove = this.eyeDist * 0.16;
    this.lidColor = [
      averageColor(wctx, leftEye.x, leftEye.y - lidAbove, this.eyeDist * 0.08),
      averageColor(wctx, rightEye.x, rightEye.y - lidAbove, this.eyeDist * 0.08),
    ];
    // Jaw patch: from the mouth line to below the chin, feathered on the sides and bottom.
    const w = this.eyeDist * 1.7;
    const h = this.eyeDist * 1.2;
    const box = { x: mouth.x - w / 2, y: mouth.y, w, h };
    const patch = document.createElement('canvas');
    patch.width = Math.ceil(w);
    patch.height = Math.ceil(h);
    const pctx = patch.getContext('2d')!;
    pctx.drawImage(img, box.x, box.y, w, h, 0, 0, w, h);
    pctx.globalCompositeOperation = 'destination-in';
    const mask = pctx.createRadialGradient(w / 2, 0, 0, w / 2, 0, Math.max(w / 2, h));
    mask.addColorStop(0, 'rgba(0,0,0,1)');
    mask.addColorStop(0.55, 'rgba(0,0,0,1)');
    mask.addColorStop(1, 'rgba(0,0,0,0)');
    pctx.fillStyle = mask;
    pctx.fillRect(0, 0, w, h);
    this.jaw = patch;
    this.jawBox = box;
  }

  draw(ctx: CanvasRenderingContext2D, f: AvatarFrame, L: PresenterLayout): void {
    const img = this.img;
    if (!img || !this.jaw) return;
    const { leftEye, rightEye, mouth, mouthWidth } = this.lm;
    // Map the photo so its eyes sit where a stock avatar's eyes sit.
    const scale = (0.64 * L.r) / this.eyeDist;
    const eyeMid = { x: (leftEye.x + rightEye.x) / 2, y: (leftEye.y + rightEye.y) / 2 };
    const neck = { x: mouth.x, y: mouth.y + this.eyeDist * 1.4 };
    ctx.save();
    ctx.translate(L.cx + f.head.yaw * L.r * 0.35, L.cy - 0.06 * L.r + f.head.pitch * L.r * 0.3);
    ctx.scale(scale, scale);
    ctx.translate(-eyeMid.x, -eyeMid.y);
    // Head motion pivots at the neck.
    ctx.translate(neck.x, neck.y);
    ctx.rotate(f.head.roll);
    ctx.translate(-neck.x, -neck.y);
    ctx.drawImage(img, 0, 0);

    const m = f.mouth;
    const ry = mouthWidth * 0.3 * m.open * (1 - m.closed);
    if (ry > mouthWidth * 0.02) {
      const rx = (mouthWidth / 2) * (0.95 + 0.15 * m.wide - 0.3 * m.round);
      ctx.beginPath();
      ctx.ellipse(mouth.x, mouth.y + ry * 0.6, rx, ry, 0, 0, Math.PI * 2);
      ctx.fillStyle = MOUTH_INSIDE;
      ctx.fill();
      if (m.teeth > 0.05) {
        ctx.save();
        ctx.clip();
        ctx.fillStyle = TEETH;
        ctx.fillRect(mouth.x - rx, mouth.y - ry * 0.4, rx * 2, ry * 0.7 * Math.min(1, m.teeth + 0.2));
        ctx.restore();
      }
      const b = this.jawBox;
      ctx.drawImage(this.jaw, b.x, b.y + ry * 1.5, b.w, b.h);
    }

    if (f.blink > 0.02) {
      [leftEye, rightEye].forEach((e, i) => {
        // A little larger than the eye, so no white rim shows around the closed lid.
        const rx = this.eyeDist * 0.27;
        const ery = this.eyeDist * 0.14;
        ctx.save();
        ctx.beginPath();
        ctx.ellipse(e.x, e.y, rx, ery, 0, 0, Math.PI * 2);
        ctx.clip();
        ctx.fillStyle = this.lidColor[i];
        const lidH = ery * 2 * f.blink;
        ctx.fillRect(e.x - rx, e.y - ery, rx * 2, lidH);
        ctx.restore();
        ctx.strokeStyle = LASH;
        ctx.lineWidth = this.eyeDist * 0.02;
        ctx.beginPath();
        const y = e.y - ery + ery * 2 * f.blink;
        ctx.moveTo(e.x - rx * 0.9, y);
        ctx.quadraticCurveTo(e.x, y + ery * 0.25, e.x + rx * 0.9, y);
        ctx.stroke();
      });
    }
    ctx.restore();
  }

  dispose(): void {
    this.img = null;
    this.jaw = null;
  }
}
