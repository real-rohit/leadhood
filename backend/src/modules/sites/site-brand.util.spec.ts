import sharp from 'sharp';
import {
  contrastWithWhite,
  paletteFromPixels,
  suggestStyle,
} from './site-brand.util.js';

/** A logo-like image: a background, a big shape in one colour and a small one in another. */
async function logo(
  bg: { r: number; g: number; b: number; alpha?: number },
  main: string,
  second?: string,
): Promise<Uint8Array> {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200">
    <circle cx="100" cy="90" r="60" fill="${main}"/>
    ${second ? `<rect x="40" y="160" width="120" height="24" fill="${second}"/>` : ''}
  </svg>`;
  const png = await sharp({
    create: {
      width: 200,
      height: 200,
      channels: 4,
      background: { alpha: 1, ...bg },
    },
  })
    .composite([{ input: Buffer.from(svg) }])
    .png()
    .toBuffer();
  const { data } = await sharp(png)
    .resize(64, 64, { fit: 'inside' })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  return data;
}

const hexToRgb = (h: string): [number, number, number] => [
  parseInt(h.slice(1, 3), 16),
  parseInt(h.slice(3, 5), 16),
  parseInt(h.slice(5, 7), 16),
];

describe('brand colours from the logo (G3.2)', () => {
  it('takes the main colour and a second hue, ignoring the white background', async () => {
    const p = paletteFromPixels(
      await logo({ r: 255, g: 255, b: 255 }, '#1d4ed8', '#f59e0b'),
    );
    expect(p).not.toBeNull();
    expect(p!.monochrome).toBe(false);
    const [r, g, b] = hexToRgb(p!.primaryColor);
    expect(b).toBeGreaterThan(r + 60); // blue
    expect(b).toBeGreaterThan(g);
    const [ar, ag, ab] = hexToRgb(p!.accentColor!);
    expect(ar).toBeGreaterThan(ab + 100); // amber
    expect(ag).toBeGreaterThan(ab);
  });

  it('works on a transparent logo and keeps white button text readable', async () => {
    // Light yellow would fail as a button colour with white text: it gets darkened.
    const p = paletteFromPixels(
      await logo({ r: 0, g: 0, b: 0, alpha: 0 }, '#fde047'),
    );
    expect(p!.accentColor).toBeNull();
    expect(contrastWithWhite(hexToRgb(p!.primaryColor))).toBeGreaterThanOrEqual(
      4.5,
    );
  });

  it('says so for a black-and-white logo, and gives nothing for a blank image', async () => {
    const p = paletteFromPixels(
      await logo({ r: 255, g: 255, b: 255 }, '#111111'),
    );
    expect(p).toMatchObject({ monochrome: true, accentColor: null });
    expect(
      paletteFromPixels(await logo({ r: 255, g: 255, b: 255 }, '#ffffff')),
    ).toBeNull();
  });
});

describe('style for the industry (G3.2)', () => {
  it('suggests a style that suits the business', () => {
    expect(suggestStyle('Natural stone', null)).toBe('luxe');
    expect(suggestStyle('Marble and granite traders', null)).toBe('luxe');
    expect(suggestStyle('Steel fabrication', null)).toBe('industrial');
    expect(suggestStyle('Sweets and namkeen', null)).toBe('heritage');
    expect(suggestStyle('Bridal makeup', null)).toBe('elegant');
    expect(suggestStyle('Dental clinic', null)).toBe('fresh');
    expect(suggestStyle('Architects', null)).toBe('studio');
    expect(suggestStyle('Software', null)).toBe('modern');
  });

  it('falls back to the description and the name, then to classic', () => {
    expect(suggestStyle(null, null, 'Sharma Sweets')).toBe('heritage');
    expect(suggestStyle('Trading', 'We sell Italian marble slabs')).toBe(
      'luxe',
    );
    expect(suggestStyle(null, null)).toBe('classic');
    expect(suggestStyle('General trading', 'Wholesale supplier')).toBe(
      'classic',
    );
  });
});
