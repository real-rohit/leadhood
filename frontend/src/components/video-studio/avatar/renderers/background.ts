/* eslint-disable no-restricted-syntax -- avatar artwork colours painted into the video, not Leadhood UI */
/**
 * Backgrounds behind the presenter. Colours here are artwork (they end up in the video), so they live
 * as data and not as UI design tokens.
 */
export type AvatarBackground =
  | { kind: 'solid'; color: string }
  | { kind: 'gradient'; from: string; to: string }
  | { kind: 'marble'; base: string; vein: string; seed: number }
  | { kind: 'image'; url: string; blur?: number }
  | { kind: 'green' };

export interface BackgroundPreset {
  id: string;
  nameKey:
    | 'webVideoAvatar.bg.studio'
    | 'webVideoAvatar.bg.marbleWhite'
    | 'webVideoAvatar.bg.marbleDark'
    | 'webVideoAvatar.bg.warm'
    | 'webVideoAvatar.bg.navy'
    | 'webVideoAvatar.bg.green';
  bg: AvatarBackground;
}

export const BACKGROUND_PRESETS: BackgroundPreset[] = [
  { id: 'studio', nameKey: 'webVideoAvatar.bg.studio', bg: { kind: 'gradient', from: '#EDE7DC', to: '#C9BFAE' } },
  { id: 'marble-white', nameKey: 'webVideoAvatar.bg.marbleWhite', bg: { kind: 'marble', base: '#F2EFEA', vein: '#9C9488', seed: 7 } },
  { id: 'marble-dark', nameKey: 'webVideoAvatar.bg.marbleDark', bg: { kind: 'marble', base: '#2B2A2E', vein: '#C8B07A', seed: 11 } },
  { id: 'warm', nameKey: 'webVideoAvatar.bg.warm', bg: { kind: 'gradient', from: '#F6D9B8', to: '#D98E5F' } },
  { id: 'navy', nameKey: 'webVideoAvatar.bg.navy', bg: { kind: 'gradient', from: '#24346E', to: '#0E1633' } },
  { id: 'green', nameKey: 'webVideoAvatar.bg.green', bg: { kind: 'green' } },
];

const GREEN_SCREEN = '#00B140';

/** Draws veined marble once into an offscreen canvas (cached per size). */
function paintMarble(w: number, h: number, base: string, vein: string, seed: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d')!;
  g.fillStyle = base;
  g.fillRect(0, 0, w, h);
  let s = seed >>> 0;
  const rnd = () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
  g.strokeStyle = vein;
  g.lineCap = 'round';
  for (let v = 0; v < 9; v += 1) {
    let x = rnd() * w;
    let y = -20;
    const drift = (rnd() - 0.5) * 2;
    g.globalAlpha = 0.12 + rnd() * 0.3;
    g.lineWidth = 0.6 + rnd() * (v < 2 ? 3.5 : 1.5);
    g.beginPath();
    g.moveTo(x, y);
    while (y < h + 20) {
      x += drift * 14 + (rnd() - 0.5) * 22;
      y += 12 + rnd() * 18;
      g.lineTo(x, y);
    }
    g.stroke();
  }
  g.globalAlpha = 1;
  return c;
}

/** Keeps decoded images and painted marble between frames. */
export class BackgroundPainter {
  private cache = new Map<string, HTMLCanvasElement | HTMLImageElement>();

  async preload(bg: AvatarBackground): Promise<void> {
    if (bg.kind !== 'image' || this.cache.has(bg.url)) return;
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.src = bg.url;
    await img.decode();
    this.cache.set(bg.url, img);
  }

  draw(ctx: CanvasRenderingContext2D, bg: AvatarBackground, w: number, h: number): void {
    if (bg.kind === 'solid' || bg.kind === 'green') {
      ctx.fillStyle = bg.kind === 'green' ? GREEN_SCREEN : bg.color;
      ctx.fillRect(0, 0, w, h);
      return;
    }
    if (bg.kind === 'gradient') {
      const g = ctx.createRadialGradient(w / 2, h * 0.35, 0, w / 2, h * 0.5, Math.max(w, h) * 0.8);
      g.addColorStop(0, bg.from);
      g.addColorStop(1, bg.to);
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
      return;
    }
    if (bg.kind === 'marble') {
      const key = `marble:${bg.base}:${bg.vein}:${bg.seed}:${w}x${h}`;
      let c = this.cache.get(key);
      if (!c) {
        c = paintMarble(w, h, bg.base, bg.vein, bg.seed);
        this.cache.set(key, c);
      }
      ctx.drawImage(c, 0, 0);
      return;
    }
    const img = this.cache.get(bg.url) as HTMLImageElement | undefined;
    if (!img) {
      ctx.fillStyle = GREEN_SCREEN;
      ctx.fillRect(0, 0, w, h);
      return;
    }
    // Cover-fit.
    const scale = Math.max(w / img.naturalWidth, h / img.naturalHeight);
    const dw = img.naturalWidth * scale;
    const dh = img.naturalHeight * scale;
    ctx.save();
    if (bg.blur) ctx.filter = `blur(${bg.blur}px)`;
    ctx.drawImage(img, (w - dw) / 2, (h - dh) / 2, dw, dh);
    ctx.restore();
  }
}
