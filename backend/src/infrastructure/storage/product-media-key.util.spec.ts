import {
  productMediaListToKeys,
  productMediaListToUrls,
  productMediaToKey,
  productMediaToUrl,
} from './product-media-key.util';
import { products } from '../../core/database/schema/products';

const KEY = 'products/org/p1/a.jpg';

describe('product media keys', () => {
  const env = { ...process.env };
  beforeEach(() => {
    process.env.S3_PRODUCTS_PUBLIC_BASE_URL = 'https://media.ventaiq.si';
    process.env.S3_PUBLIC_BASE_URL =
      'https://acct.r2.cloudflarestorage.com/ai-crm-media';
  });
  afterAll(() => {
    process.env = env;
  });

  it('saves our links as keys, on the current and the old host', () => {
    expect(productMediaToKey(`https://media.ventaiq.si/${KEY}`)).toBe(KEY);
    expect(productMediaToKey(`https://media.ventaiq.in/${KEY}`)).toBe(KEY);
    expect(productMediaToKey(KEY)).toBe(KEY);
  });

  it('leaves outside links, links with a query and non-product paths alone', () => {
    const easystone = 'https://easystone.co.in//public/uploads/1.jpg';
    expect(productMediaToKey(easystone)).toBe(easystone);
    expect(productMediaToKey(`https://media.ventaiq.in/${KEY}?v=2`)).toBe(
      `https://media.ventaiq.in/${KEY}?v=2`,
    );
    expect(productMediaToKey('https://media.ventaiq.in/marketing/x.mp4')).toBe(
      'https://media.ventaiq.in/marketing/x.mp4',
    );
    expect(
      productMediaToKey(
        'https://acct.r2.cloudflarestorage.com/ai-crm-media/group-actions/o/a.jpg',
      ),
    ).toBe(
      'https://acct.r2.cloudflarestorage.com/ai-crm-media/group-actions/o/a.jpg',
    );
  });

  it('builds links from the env base, so a domain change is an env change', () => {
    expect(productMediaToUrl(KEY)).toBe(`https://media.ventaiq.si/${KEY}`);
    process.env.S3_PRODUCTS_PUBLIC_BASE_URL = 'https://media.ventaiq.in/';
    expect(productMediaToUrl(KEY)).toBe(`https://media.ventaiq.in/${KEY}`);
    // Old rows that still hold a full link are passed through.
    expect(productMediaToUrl('https://easystone.co.in/x.jpg')).toBe(
      'https://easystone.co.in/x.jpg',
    );
  });

  it('keeps the key when no public base is set (local dev without S3)', () => {
    delete process.env.S3_PRODUCTS_PUBLIC_BASE_URL;
    delete process.env.S3_PUBLIC_BASE_URL;
    expect(productMediaToUrl(KEY)).toBe(KEY);
    expect(productMediaToKey(`https://media.ventaiq.in/${KEY}`)).toBe(KEY);
  });

  it('maps lists and ignores non-strings', () => {
    expect(
      productMediaListToKeys([
        `https://media.ventaiq.in/${KEY}`,
        'https://x.com/a.jpg',
        5,
      ]),
    ).toEqual([KEY, 'https://x.com/a.jpg', 5]);
    expect(productMediaListToUrls([KEY])).toEqual([
      `https://media.ventaiq.si/${KEY}`,
    ]);
    expect(productMediaListToUrls(null)).toBeNull();
  });

  it('drizzle columns save keys and read links', () => {
    const images = products.images as unknown as {
      mapToDriverValue: (v: string[]) => string;
      mapFromDriverValue: (v: unknown) => string[];
    };
    expect(
      images.mapToDriverValue([
        `https://media.ventaiq.in/${KEY}`,
        'https://x.com/a.jpg',
      ]),
    ).toBe(JSON.stringify([KEY, 'https://x.com/a.jpg']));
    expect(images.mapFromDriverValue(JSON.stringify([KEY]))).toEqual([
      `https://media.ventaiq.si/${KEY}`,
    ]);
    expect(images.mapFromDriverValue([KEY])).toEqual([
      `https://media.ventaiq.si/${KEY}`,
    ]);
  });
});
