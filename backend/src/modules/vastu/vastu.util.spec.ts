import { BadRequestException } from '@nestjs/common';
import { mapsKeys, vastuAiModel, vastuEnabled } from './vastu-flags.js';
import { TtlCache, decodeVastuImage, parseRoadPoints, vastuImageFileName } from './vastu.util.js';

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0, 1, 2, 3, 4]);
const JPG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]);

describe('vastu flags', () => {
  const env = process.env.VASTU_MODULE;
  afterEach(() => {
    if (env === undefined) delete process.env.VASTU_MODULE;
    else process.env.VASTU_MODULE = env;
  });

  it('is off unless the organization opted in', () => {
    delete process.env.VASTU_MODULE;
    expect(vastuEnabled(null)).toBe(false);
    expect(vastuEnabled({ enabledModules: { vastu: 'yes' } })).toBe(false);
    expect(vastuEnabled({ enabledModules: { vastu: true } })).toBe(true);
  });

  it('the env kill-switch turns it off for everyone', () => {
    process.env.VASTU_MODULE = 'false';
    expect(vastuEnabled({ enabledModules: { vastu: true } })).toBe(false);
  });

  it('one Google Maps key serves both browser and server; separate keys win', () => {
    expect(mapsKeys({ GOOGLE_MAPS_API_KEY: 'one' })).toEqual({ browser: 'one', server: 'one' });
    expect(mapsKeys({ GOOGLE_MAPS_API_KEY: 'one', GOOGLE_MAPS_SERVER_KEY: 'srv' })).toEqual({ browser: 'one', server: 'srv' });
    expect(mapsKeys({})).toEqual({ browser: null, server: null });
  });

  it('reads the Vastu-only AI model', () => {
    expect(vastuAiModel({ vastu: { aiModel: ' gemini-3.1-pro ' } })).toBe('gemini-3.1-pro');
    expect(vastuAiModel({ vastu: { aiModel: '' } })).toBeNull();
    expect(vastuAiModel({})).toBeNull();
  });
});

describe('decodeVastuImage', () => {
  it('accepts PNG and JPEG by their bytes, with or without a data URL prefix', () => {
    expect(decodeVastuImage(PNG.toString('base64'))).toMatchObject({ mimeType: 'image/png', ext: 'png' });
    expect(decodeVastuImage('data:image/png;base64,' + JPG.toString('base64'))).toMatchObject({
      mimeType: 'image/jpeg',
      ext: 'jpg',
    });
  });

  it('rejects non-images and bad base64', () => {
    expect(() => decodeVastuImage(Buffer.from('<svg>hello world</svg>').toString('base64'))).toThrow(
      BadRequestException,
    );
    expect(() => decodeVastuImage('not base64!')).toThrow(BadRequestException);
    expect(() => decodeVastuImage('')).toThrow(BadRequestException);
  });
});

describe('vastu helpers', () => {
  it('names image files per kind', () => {
    expect(vastuImageFileName('plan', 0, 'jpg')).toBe('plan.jpg');
    expect(vastuImageFileName('floor', 2, 'png')).toBe('floor-2.png');
    expect(vastuImageFileName('thumb', 5, 'webp')).toBe('thumb.webp');
  });

  it('parses road points and enforces the 100-point limit', () => {
    expect(parseRoadPoints('26.5,74.8|26.6,74.9')).toEqual([
      { lat: 26.5, lng: 74.8 },
      { lat: 26.6, lng: 74.9 },
    ]);
    expect(() => parseRoadPoints('')).toThrow(BadRequestException);
    expect(() => parseRoadPoints('95,10')).toThrow(BadRequestException);
    expect(() => parseRoadPoints(Array(101).fill('1,1').join('|'))).toThrow(BadRequestException);
  });

  it('TtlCache expires entries and keeps its size bounded', () => {
    const c = new TtlCache<number>(1000, 2);
    c.set('a', 1);
    c.set('b', 2);
    c.set('c', 3);
    expect(c.get('a')).toBeUndefined();
    expect(c.get('c')).toBe(3);
    const now = Date.now();
    jest.spyOn(Date, 'now').mockReturnValue(now + 5000);
    expect(c.get('c')).toBeUndefined();
    jest.restoreAllMocks();
  });
});
