'use client';

import type { Crop } from '../lib';

export type PlanFile = {
  /** Full-resolution page (up to 5000 px), kept in memory for the zoomed AI pass. */
  big: HTMLCanvasElement;
  /** 2400 px JPEG shown on the map, stored and sent to the AI. */
  src: string;
  w: number;
  h: number;
};

const loadImg = (url: string) => new Promise<HTMLImageElement>((ok, no) => {
  const i = new Image();
  i.onload = () => ok(i);
  i.onerror = () => no(new Error('Could not open the image'));
  i.src = url;
});

const whiteCanvas = (w: number, h: number) => {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h));
  const x = c.getContext('2d')!;
  x.fillStyle = 'white'; x.fillRect(0, 0, c.width, c.height);
  return c;
};

/** Photo or PDF (first page) → a big canvas and a 2400 px JPEG, same sizes as the original app. */
export async function readPlanFile(f: File): Promise<PlanFile> {
  let big: HTMLCanvasElement;
  if (f.type === 'application/pdf' || /\.pdf$/i.test(f.name)) {
    const pdfjs = await import('pdfjs-dist');
    pdfjs.GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url).toString();
    const pdf = await pdfjs.getDocument({ data: await f.arrayBuffer() }).promise, page = await pdf.getPage(1);
    const v1 = page.getViewport({ scale: 1 }), vp = page.getViewport({ scale: Math.min(8, 5000 / Math.max(v1.width, v1.height)) });
    big = whiteCanvas(vp.width, vp.height);
    await page.render({ canvasContext: big.getContext('2d')!, viewport: vp }).promise;
  } else {
    const url = URL.createObjectURL(f);
    try {
      const img = await loadImg(url), k = Math.min(1, 5000 / Math.max(img.naturalWidth, img.naturalHeight));
      big = whiteCanvas(img.naturalWidth * k, img.naturalHeight * k);
      big.getContext('2d')!.drawImage(img, 0, 0, big.width, big.height);
    } finally {
      URL.revokeObjectURL(url);
    }
  }
  const k = Math.min(1, 2400 / Math.max(big.width, big.height)), c = whiteCanvas(big.width * k, big.height * k);
  c.getContext('2d')!.drawImage(big, 0, 0, c.width, c.height);
  return { big, src: c.toDataURL('image/jpeg', 0.88), w: c.width, h: c.height };
}

/** A crop of the page (image fractions) at up to `k`× for the zoomed AI pass, as a JPEG data URL. */
export function cropToJpeg(src: HTMLCanvasElement | HTMLImageElement, z: Crop, size: { w: number; h: number }): string {
  const sw = (src as HTMLCanvasElement).width || (src as HTMLImageElement).naturalWidth;
  const sh = (src as HTMLCanvasElement).height || (src as HTMLImageElement).naturalHeight;
  const cv = whiteCanvas(size.w, size.h);
  cv.getContext('2d')!.drawImage(src, z.x * sw, z.y * sh, z.w * sw, z.h * sh, 0, 0, cv.width, cv.height);
  return cv.toDataURL('image/jpeg', 0.92);
}

/** Small JPEG of a picture for the projects list. */
export async function thumbnailOf(src: string, max = 480): Promise<string> {
  const img = await loadImg(src), k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
  const c = whiteCanvas(img.naturalWidth * k, img.naturalHeight * k);
  c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.8);
}

export const base64Of = (dataUrl: string) => dataUrl.slice(dataUrl.indexOf(',') + 1);
export { loadImg };
