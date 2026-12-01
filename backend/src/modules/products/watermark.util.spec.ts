import sharp from 'sharp';
import { DEFAULT_WATERMARK, applyWatermark, resolveWatermark, watermarkOffset } from './watermark.util';

const solid = (width: number, height: number, rgb: [number, number, number], format: 'jpeg' | 'png' = 'png') =>
  sharp({ create: { width, height, channels: 3, background: { r: rgb[0], g: rgb[1], b: rgb[2] } } })
    .toFormat(format)
    .toBuffer();

const pixel = async (img: Buffer, x: number, y: number) => {
  const { data, info } = await sharp(img).raw().toBuffer({ resolveWithObject: true });
  const i = (y * info.width + x) * info.channels;
  return [data[i], data[i + 1], data[i + 2]];
};

describe('watermark', () => {
  it('fills defaults and clamps values', () => {
    expect(resolveWatermark(undefined)).toEqual(DEFAULT_WATERMARK);
    expect(resolveWatermark({ position: 'nowhere', sizePct: 99, opacity: 1, margin: 'huge', enabled: true })).toEqual({
      ...DEFAULT_WATERMARK,
      enabled: true,
      sizePct: 30,
      opacity: 30,
    });
    expect(resolveWatermark({ sizePct: 20 }, { ...DEFAULT_WATERMARK, position: 'center' }).position).toBe('center');
  });

  it('places the logo by position and margin (% of photo width)', () => {
    const photo = { width: 1000, height: 800 };
    const logo = { width: 150, height: 50 };
    expect(watermarkOffset(photo, logo, 'bottom-right', 'medium')).toEqual({ left: 810, top: 710 });
    expect(watermarkOffset(photo, logo, 'top-left', 'small')).toEqual({ left: 20, top: 20 });
    expect(watermarkOffset(photo, logo, 'center', 'large')).toEqual({ left: 425, top: 375 });
  });

  it('stamps the logo in the chosen corner only, keeping the format', async () => {
    const photo = await solid(400, 300, [255, 255, 255], 'jpeg');
    const logo = await solid(100, 50, [255, 0, 0]);
    const out = await applyWatermark(photo, logo, { ...DEFAULT_WATERMARK, position: 'bottom-right', opacity: 100, sizePct: 20 });
    expect((await sharp(out).metadata()).format).toBe('jpeg');
    // Logo is 80×40 at (304, 244); far corner stays white.
    const [r, g] = await pixel(out, 340, 260);
    expect(r).toBeGreaterThan(200);
    expect(g).toBeLessThan(60);
    const [, g2] = await pixel(out, 20, 20);
    expect(g2).toBeGreaterThan(240);
  });

  it('applies transparency', async () => {
    const photo = await solid(400, 300, [255, 255, 255]);
    const logo = await solid(100, 50, [255, 0, 0]);
    const out = await applyWatermark(photo, logo, { ...DEFAULT_WATERMARK, position: 'top-left', opacity: 50, sizePct: 20, margin: 'small' });
    const [, g] = await pixel(out, 30, 20);
    expect(g).toBeGreaterThan(100);
    expect(g).toBeLessThan(160);
  });
});
