import sharp from 'sharp';
import { isPreviewablePhoto, photoPreview, previewWidth } from './photo-preview.util.js';

describe('photo preview', () => {
  it('clamps the asked width and ignores junk', () => {
    expect(previewWidth(undefined)).toBeNull();
    expect(previewWidth('abc')).toBeNull();
    expect(previewWidth('50')).toBe(160);
    expect(previewWidth('720')).toBe(720);
    expect(previewWidth('5000')).toBe(1080);
  });

  it('only previews still photos', () => {
    expect(isPreviewablePhoto('image/jpeg')).toBe(true);
    expect(isPreviewablePhoto('image/webp')).toBe(true);
    expect(isPreviewablePhoto('image/gif')).toBe(false);
    expect(isPreviewablePhoto('application/pdf')).toBe(false);
  });

  it('makes a small JPEG, never wider than the photo', async () => {
    const big = await sharp({ create: { width: 3000, height: 2000, channels: 3, background: '#88aacc' } })
      .png()
      .toBuffer();
    const out = await photoPreview('k1', big, 720);
    const meta = await sharp(out).metadata();
    expect(meta.format).toBe('jpeg');
    expect(meta.width).toBe(720);
    expect(out.length).toBeLessThan(big.length);
    const small = await sharp({ create: { width: 300, height: 200, channels: 3, background: '#88aacc' } }).jpeg().toBuffer();
    expect((await sharp(await photoPreview('k2', small, 720)).metadata()).width).toBe(300);
  });
});
