/* eslint-disable no-restricted-syntax -- avatar artwork colours painted into the video, not Leadhood UI */
/**
 * Stock presenters drawn with Canvas 2D: no model files, no asset licences, light on phones, and they
 * render the same headless on a CPU server. Everything is sized from the head radius `r`.
 */
import type { AvatarFrame, MouthShape } from '../core/types';
import type { PresenterLayout } from '../core/layout';
import type { AvatarRenderer, StockAvatar, StockAvatarLook } from './types';

// Artwork colours (they are painted into the video, not UI colours).
const MOUTH_INSIDE = '#3A1518';
const TEETH = '#FBF8F2';
const TONGUE = '#C85A64';
const EYE_WHITE = '#FBFAF7';
const PUPIL = '#141414';
const OUTLINE = 'rgba(30, 20, 15, 0.35)';
const GLASSES = '#2A2A2A';

export const STOCK_AVATARS: StockAvatar[] = [
  {
    id: 'aarav',
    nameKey: 'webVideoAvatar.stock.aarav',
    look: { skin: '#C68B5E', skinShade: '#A8704A', hair: '#1E1612', hairStyle: 'short', eyes: '#3B2414', lips: '#9A5A4C', outfit: '#1F3A6B', outfitAccent: '#F2EFE8' },
  },
  {
    id: 'priya',
    nameKey: 'webVideoAvatar.stock.priya',
    look: { skin: '#D9A27A', skinShade: '#BC8660', hair: '#231814', hairStyle: 'long', eyes: '#3B2414', lips: '#B04A55', outfit: '#8E2F45', outfitAccent: '#E7B65A', scarf: '#E7B65A' },
  },
  {
    id: 'rohan',
    nameKey: 'webVideoAvatar.stock.rohan',
    look: { skin: '#A8704A', skinShade: '#8A5938', hair: '#16100D', hairStyle: 'side', eyes: '#2B1A10', lips: '#7E4A3E', outfit: '#2F4F3A', outfitAccent: '#EDE7DC', beard: true },
  },
  {
    id: 'meera',
    nameKey: 'webVideoAvatar.stock.meera',
    look: { skin: '#E3B48E', skinShade: '#C79670', hair: '#3A2A20', hairStyle: 'bun', eyes: '#4A2E1A', lips: '#B85A5A', outfit: '#F2EFE8', outfitAccent: '#16296B', glasses: true },
  },
  {
    id: 'kabir',
    nameKey: 'webVideoAvatar.stock.kabir',
    look: { skin: '#8C5A3C', skinShade: '#704530', hair: '#121212', hairStyle: 'curly', eyes: '#24160D', lips: '#6E3E33', outfit: '#3B3B3F', outfitAccent: '#C8B07A' },
  },
  {
    id: 'vikram',
    nameKey: 'webVideoAvatar.stock.vikram',
    look: { skin: '#C99470', skinShade: '#AD7A58', hair: '#8F8A84', hairStyle: 'bald', eyes: '#3B2414', lips: '#8E5548', outfit: '#16296B', outfitAccent: '#F2EFE8', beard: true, glasses: true },
  },
];

export function stockAvatarById(id: string): StockAvatar {
  return STOCK_AVATARS.find((a) => a.id === id) ?? STOCK_AVATARS[0];
}

function ellipse(ctx: CanvasRenderingContext2D, x: number, y: number, rx: number, ry: number, fill: string) {
  ctx.beginPath();
  ctx.ellipse(x, y, Math.max(0.01, rx), Math.max(0.01, ry), 0, 0, Math.PI * 2);
  ctx.fillStyle = fill;
  ctx.fill();
}

function drawHand(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, angle: number, look: StockAvatarLook) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.fillStyle = look.outfit;
  ctx.beginPath();
  ctx.roundRect(-0.13 * r, 0.1 * r, 0.26 * r, 0.9 * r, 0.1 * r); // sleeve
  ctx.fill();
  ellipse(ctx, 0, 0, 0.17 * r, 0.2 * r, look.skin); // palm
  ctx.fillStyle = look.skin;
  for (let f = 0; f < 4; f += 1) {
    ctx.beginPath();
    ctx.roundRect(-0.15 * r + f * 0.085 * r, -0.36 * r + Math.abs(f - 1.5) * 0.04 * r, 0.07 * r, 0.25 * r, 0.035 * r);
    ctx.fill();
  }
  ctx.beginPath();
  ctx.roundRect(0.12 * r, -0.08 * r, 0.07 * r, 0.2 * r, 0.035 * r); // thumb
  ctx.fill();
  ctx.restore();
}

function drawBody(ctx: CanvasRenderingContext2D, L: PresenterLayout, f: AvatarFrame, look: StockAvatarLook) {
  const { cx, cy, r, height } = L;
  const sway = f.head.roll * r * 0.4;
  const top = cy + r * 1.15;
  ctx.save();
  ctx.translate(sway, 0);
  // Neck
  ctx.fillStyle = look.skinShade;
  ctx.fillRect(cx - 0.28 * r, cy + 0.6 * r, 0.56 * r, 0.75 * r);
  // Torso
  const w = r * 2.3;
  ctx.fillStyle = look.outfit;
  ctx.beginPath();
  ctx.moveTo(cx - 0.35 * r, top);
  ctx.quadraticCurveTo(cx - w, top + 0.15 * r, cx - w * 1.05, top + r * 1.2);
  ctx.lineTo(cx - w * 1.15, height + 10);
  ctx.lineTo(cx + w * 1.15, height + 10);
  ctx.lineTo(cx + w * 1.05, top + r * 1.2);
  ctx.quadraticCurveTo(cx + w, top + 0.15 * r, cx + 0.35 * r, top);
  ctx.closePath();
  ctx.fill();
  // Collar
  ctx.fillStyle = look.outfitAccent;
  ctx.beginPath();
  ctx.moveTo(cx - 0.36 * r, top);
  ctx.lineTo(cx, top + 0.55 * r);
  ctx.lineTo(cx + 0.36 * r, top);
  ctx.lineTo(cx + 0.2 * r, top - 0.02 * r);
  ctx.lineTo(cx, top + 0.3 * r);
  ctx.lineTo(cx - 0.2 * r, top - 0.02 * r);
  ctx.closePath();
  ctx.fill();
  if (look.scarf) {
    ctx.fillStyle = look.scarf;
    ctx.globalAlpha = 0.9;
    ctx.beginPath();
    ctx.moveTo(cx + 0.5 * r, top + 0.05 * r);
    ctx.quadraticCurveTo(cx + 1.6 * r, top + 0.2 * r, cx + 1.7 * r, height + 10);
    ctx.lineTo(cx + 1.15 * r, height + 10);
    ctx.quadraticCurveTo(cx + 1.0 * r, top + 0.9 * r, cx + 0.3 * r, top + 0.15 * r);
    ctx.closePath();
    ctx.fill();
    ctx.globalAlpha = 1;
  }
  ctx.restore();
}

function drawGestures(ctx: CanvasRenderingContext2D, L: PresenterLayout, f: AvatarFrame, look: StockAvatarLook) {
  const { cx, cy, r } = L;
  const g = f.gesture;
  if (g.wave > 0.01) {
    const lift = g.wave;
    const swing = Math.sin(f.tMs / 120) * 0.35 * lift;
    drawHand(ctx, cx + 1.55 * r, cy + r * (2.4 - 1.9 * lift), r, swing, look);
  }
  if (g.point > 0.01) {
    drawHand(ctx, cx - 1.2 * r, cy + r * (2.6 - 0.8 * g.point), r, -0.5 * g.point, look);
  }
  if (g.open > 0.01) {
    const y = cy + r * (2.9 - 0.6 * g.open);
    drawHand(ctx, cx - 1.0 * r, y, r, -0.35, look);
    drawHand(ctx, cx + 1.0 * r, y, r, 0.35, look);
  }
}

function drawBackHair(ctx: CanvasRenderingContext2D, r: number, look: StockAvatarLook) {
  ctx.fillStyle = look.hair;
  if (look.hairStyle === 'long') {
    ctx.beginPath();
    ctx.moveTo(-0.92 * r, -0.2 * r);
    ctx.bezierCurveTo(-1.12 * r, 0.6 * r, -1.05 * r, 1.25 * r, -0.7 * r, 1.45 * r);
    ctx.quadraticCurveTo(0, 1.62 * r, 0.7 * r, 1.45 * r);
    ctx.bezierCurveTo(1.05 * r, 1.25 * r, 1.12 * r, 0.6 * r, 0.92 * r, -0.2 * r);
    ctx.closePath();
    ctx.fill();
  } else if (look.hairStyle === 'bun') {
    ellipse(ctx, 0, -1.12 * r, 0.38 * r, 0.32 * r, look.hair);
  }
}

function drawFrontHair(ctx: CanvasRenderingContext2D, r: number, look: StockAvatarLook) {
  ctx.fillStyle = look.hair;
  const s = look.hairStyle;
  if (s === 'bald') {
    ctx.globalAlpha = 0.85;
    ellipse(ctx, -0.8 * r, -0.05 * r, 0.12 * r, 0.3 * r, look.hair);
    ellipse(ctx, 0.8 * r, -0.05 * r, 0.12 * r, 0.3 * r, look.hair);
    ctx.globalAlpha = 1;
    return;
  }
  if (s === 'curly') {
    for (let i = 0; i < 11; i += 1) {
      const a = Math.PI * (1.05 + (i / 10) * 0.9);
      ellipse(ctx, Math.cos(a) * 0.8 * r, -0.12 * r + Math.sin(a) * 0.9 * r, 0.24 * r, 0.22 * r, look.hair);
    }
    return;
  }
  ctx.beginPath();
  ctx.moveTo(-0.86 * r, -0.05 * r);
  ctx.quadraticCurveTo(-0.95 * r, -1.05 * r, 0, -1.08 * r);
  ctx.quadraticCurveTo(0.95 * r, -1.05 * r, 0.86 * r, -0.05 * r);
  if (s === 'side') {
    ctx.quadraticCurveTo(0.7 * r, -0.55 * r, 0.1 * r, -0.62 * r);
    ctx.quadraticCurveTo(-0.5 * r, -0.6 * r, -0.86 * r, -0.05 * r);
  } else if (s === 'long' || s === 'bun') {
    ctx.quadraticCurveTo(0.55 * r, -0.75 * r, 0.02 * r, -0.72 * r);
    ctx.quadraticCurveTo(-0.55 * r, -0.75 * r, -0.86 * r, -0.05 * r);
  } else {
    ctx.quadraticCurveTo(0.6 * r, -0.62 * r, 0, -0.66 * r);
    ctx.quadraticCurveTo(-0.6 * r, -0.62 * r, -0.86 * r, -0.05 * r);
  }
  ctx.closePath();
  ctx.fill();
}

function drawEye(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, f: AvatarFrame, look: StockAvatarLook, side: -1 | 1) {
  const ew = 0.15 * r;
  const eh = 0.095 * r;
  ctx.save();
  ctx.beginPath();
  ctx.ellipse(x, y, ew, eh, 0, 0, Math.PI * 2);
  ctx.clip();
  ellipse(ctx, x, y, ew, eh, EYE_WHITE);
  const gaze = f.head.yaw * -0.4 * r;
  ellipse(ctx, x + gaze, y, 0.07 * r, 0.075 * r, look.eyes);
  ellipse(ctx, x + gaze, y, 0.033 * r, 0.035 * r, PUPIL);
  ellipse(ctx, x + gaze + 0.025 * r, y - 0.025 * r, 0.014 * r, 0.014 * r, EYE_WHITE);
  // Lid: closes from the top. A little smile squint lifts the lower lid.
  const lid = Math.min(1, f.blink + f.smile * 0.12);
  ctx.fillStyle = look.skin;
  ctx.fillRect(x - ew, y - eh, ew * 2, eh * 2 * lid);
  ctx.fillRect(x - ew, y + eh - eh * 0.25 * f.smile, ew * 2, eh);
  ctx.restore();
  // Lash line on the lid edge.
  ctx.strokeStyle = PUPIL;
  ctx.lineWidth = Math.max(1, 0.018 * r);
  ctx.beginPath();
  const ly = y - eh + eh * 2 * Math.min(1, f.blink);
  ctx.ellipse(x, Math.min(ly, y + eh), ew, f.blink > 0.9 ? 0.01 : eh * (1 - f.blink), 0, Math.PI, Math.PI * 2);
  ctx.stroke();
  // Brow
  const lift = f.brow * 0.09 * r;
  ctx.strokeStyle = look.hair;
  ctx.lineWidth = 0.045 * r;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(x - ew * 1.1, y - 0.2 * r - lift + side * 0.01 * r);
  ctx.quadraticCurveTo(x, y - 0.27 * r - lift * 1.2, x + ew * 1.1, y - 0.2 * r - lift - side * 0.01 * r);
  ctx.stroke();
}

export function drawMouth(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, m: MouthShape, smile: number, lipColor: string) {
  const w = 0.22 * r * (1 + 0.35 * m.wide - 0.4 * m.round);
  const openH = 0.34 * r * m.open * (1 - m.closed);
  const corner = (0.04 * smile - 0.02 * m.round) * r;
  ctx.lineCap = 'round';
  if (openH < 0.012 * r) {
    ctx.strokeStyle = lipColor;
    ctx.lineWidth = Math.max(1.5, 0.035 * r * (1 + m.closed * 0.6));
    ctx.beginPath();
    ctx.moveTo(x - w, y - corner);
    ctx.quadraticCurveTo(x, y + corner * 1.5 + 0.02 * r, x + w, y - corner);
    ctx.stroke();
    return;
  }
  const top = y - openH * 0.35;
  const bot = y + openH * 0.65;
  const path = () => {
    ctx.beginPath();
    ctx.moveTo(x - w, y - corner);
    ctx.quadraticCurveTo(x - w * 0.5, top - 0.02 * r, x, top);
    ctx.quadraticCurveTo(x + w * 0.5, top - 0.02 * r, x + w, y - corner);
    ctx.quadraticCurveTo(x + w * 0.6, bot, x, bot);
    ctx.quadraticCurveTo(x - w * 0.6, bot, x - w, y - corner);
    ctx.closePath();
  };
  path();
  ctx.fillStyle = MOUTH_INSIDE;
  ctx.fill();
  ctx.save();
  path();
  ctx.clip();
  if (m.teeth > 0.05) {
    ctx.fillStyle = TEETH;
    ctx.fillRect(x - w, top - 1, w * 2, (bot - top) * 0.28 * Math.min(1, m.teeth + 0.2));
  }
  if (m.tongue > 0.05 || m.open > 0.5) {
    ellipse(ctx, x, bot, w * 0.6, (bot - top) * 0.35 * Math.max(m.tongue, 0.6), TONGUE);
  }
  ctx.restore();
  path();
  ctx.strokeStyle = lipColor;
  ctx.lineWidth = Math.max(1.5, 0.04 * r);
  ctx.stroke();
}

function drawHead(ctx: CanvasRenderingContext2D, L: PresenterLayout, f: AvatarFrame, look: StockAvatarLook) {
  const { r } = L;
  ctx.save();
  ctx.translate(L.cx + f.head.yaw * r * 0.6 + f.head.roll * r * 0.4, L.cy + f.head.pitch * r * 0.5);
  ctx.rotate(f.head.roll);
  drawBackHair(ctx, r, look);
  // Ears
  ellipse(ctx, -0.83 * r, 0.05 * r, 0.12 * r, 0.2 * r, look.skinShade);
  ellipse(ctx, 0.83 * r, 0.05 * r, 0.12 * r, 0.2 * r, look.skinShade);
  // Face (jaw drops a touch with the mouth)
  const jaw = f.mouth.open * 0.05 * r;
  ctx.beginPath();
  ctx.ellipse(0, 0.02 * r + jaw / 2, 0.82 * r, 1.0 * r + jaw / 2, 0, 0, Math.PI * 2);
  ctx.fillStyle = look.skin;
  ctx.fill();
  ctx.strokeStyle = OUTLINE;
  ctx.lineWidth = Math.max(1, 0.012 * r);
  ctx.stroke();
  const fx = f.head.yaw * r * 1.1; // features slide with the turn
  const fy = f.head.pitch * r * 0.4;
  if (look.beard) {
    ctx.fillStyle = look.hair;
    ctx.globalAlpha = 0.9;
    ctx.beginPath();
    ctx.moveTo(-0.75 * r + fx * 0.3, 0.2 * r);
    ctx.quadraticCurveTo(-0.7 * r, 1.05 * r + jaw, fx * 0.5, 1.08 * r + jaw);
    ctx.quadraticCurveTo(0.7 * r, 1.05 * r + jaw, 0.75 * r + fx * 0.3, 0.2 * r);
    ctx.quadraticCurveTo(0.45 * r, 0.6 * r, fx, 0.58 * r);
    ctx.quadraticCurveTo(-0.45 * r, 0.6 * r, -0.75 * r + fx * 0.3, 0.2 * r);
    ctx.fill();
    ctx.globalAlpha = 1;
  }
  drawEye(ctx, -0.32 * r + fx, -0.06 * r + fy, r, f, look, -1);
  drawEye(ctx, 0.32 * r + fx, -0.06 * r + fy, r, f, look, 1);
  // Nose
  ctx.strokeStyle = look.skinShade;
  ctx.lineWidth = 0.035 * r;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(fx * 1.15 - 0.02 * r, 0.05 * r + fy);
  ctx.quadraticCurveTo(fx * 1.2 - 0.08 * r, 0.25 * r + fy, fx * 1.15 + 0.04 * r, 0.27 * r + fy);
  ctx.stroke();
  // Cheeks
  ctx.globalAlpha = 0.12 + 0.1 * f.smile;
  ellipse(ctx, -0.5 * r + fx * 0.8, 0.3 * r, 0.14 * r, 0.08 * r, look.lips);
  ellipse(ctx, 0.5 * r + fx * 0.8, 0.3 * r, 0.14 * r, 0.08 * r, look.lips);
  ctx.globalAlpha = 1;
  drawMouth(ctx, fx * 1.05, 0.5 * r + fy + jaw * 0.5, r, f.mouth, f.smile, look.lips);
  drawFrontHair(ctx, r, look);
  if (look.glasses) {
    ctx.strokeStyle = GLASSES;
    ctx.lineWidth = 0.03 * r;
    for (const sx of [-1, 1]) {
      ctx.beginPath();
      ctx.roundRect(sx * 0.32 * r + fx - 0.2 * r, -0.17 * r + fy, 0.4 * r, 0.24 * r, 0.08 * r);
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.moveTo(-0.12 * r + fx, -0.07 * r + fy);
    ctx.lineTo(0.12 * r + fx, -0.07 * r + fy);
    ctx.stroke();
  }
  ctx.restore();
}

export class StockAvatarRenderer implements AvatarRenderer {
  readonly kind = 'stock' as const;
  constructor(private readonly avatar: StockAvatar) {}

  async load(): Promise<void> {}

  draw(ctx: CanvasRenderingContext2D, frame: AvatarFrame, layout: PresenterLayout): void {
    const look = this.avatar.look;
    drawBody(ctx, layout, frame, look);
    drawHead(ctx, layout, frame, look);
    drawGestures(ctx, layout, frame, look);
  }

  dispose(): void {}
}
