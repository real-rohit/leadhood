import {
  bestBannerPhoto,
  cleanDirection,
  cleanOrder,
  cleanVariant,
  focusPosition,
  ruleDirection,
  type ArtPage,
} from './site-art.util.js';

const page: ArtPage = {
  pageId: 'p1',
  title: 'Home',
  slug: '',
  sections: [
    {
      id: 'h',
      type: 'hero',
      heading: 'Hi',
      count: 0,
      variant: null,
      materialId: null,
    },
    { id: 'f', type: 'features', heading: 'Why', count: 3, variant: null },
    { id: 'g', type: 'gallery', heading: 'Gallery', count: 2, variant: null },
    { id: 'c', type: 'cta', heading: 'Ask', count: 0, variant: null },
    { id: 'k', type: 'contact', heading: 'Contact', count: 0, variant: null },
  ],
};

describe('art direction rules (G3.5)', () => {
  it('keeps every section once, banner first, call-to-action then contact last', () => {
    expect(
      cleanOrder(['c', 'g', 'nope', 'g', 'k', 'f'], page.sections),
    ).toEqual(['h', 'g', 'f', 'c', 'k']);
    expect(cleanOrder('junk', page.sections)).toEqual([
      'h',
      'f',
      'g',
      'c',
      'k',
    ]);
  });

  it('only allows layouts a section has, and none made for many items when there are few', () => {
    const [hero, features, gallery] = page.sections;
    expect(cleanVariant(hero, 'cover')).toBe('cover');
    expect(cleanVariant(hero, 'masonry')).toBe('auto');
    expect(cleanVariant(features, 'numbered')).toBe('numbered');
    expect(cleanVariant(gallery, 'masonry')).toBe('grid'); // 2 photos
    expect(cleanVariant(page.sections[4], 'band')).toBe('auto'); // contact has no layouts
  });

  it('prefers a wide photo for the banner, keeping a valid current one', () => {
    const photos = [
      { id: 'tall', name: '', tags: [], ratio: 0.7 },
      { id: 'wide', name: '', tags: [], ratio: 1.6 },
    ];
    expect(bestBannerPhoto(photos)).toBe('wide');
    expect(bestBannerPhoto(photos, 'tall')).toBe('tall');
    expect(bestBannerPhoto(photos, 'gone')).toBe('wide');
    expect(bestBannerPhoto([])).toBeNull();
  });

  it('turns any proposal into a safe one', () => {
    const d = cleanDirection(
      {
        theme: 'neon',
        reason: 'x'.repeat(500),
        pages: [
          {
            pageId: 'p1',
            order: ['f', 'h'],
            variants: { h: 'banner', f: 'bogus' },
            heroPhotoId: 'evil',
          },
        ],
      },
      [page],
      [{ id: 'ph1', name: 'Showroom', tags: [], ratio: 1.5 }],
      'luxe',
    );
    expect(d.theme).toBe('luxe');
    expect(d.reason).toHaveLength(240);
    expect(d.pages[0]).toEqual({
      pageId: 'p1',
      order: ['h', 'f', 'g', 'c', 'k'],
      variants: { h: 'banner', f: 'auto', g: 'auto', c: 'auto', k: 'auto' },
      heroPhotoId: 'ph1',
    });
    expect(
      ruleDirection([page], [], 'classic').pages[0].heroPhotoId,
    ).toBeNull();
  });

  it('turns sharp attention points into CSS positions', () => {
    expect(focusPosition(202, 33, 240, 120)).toBe('84% 28%');
    expect(focusPosition(undefined, 10, 100, 100)).toBe('50% 10%');
    expect(focusPosition(undefined, undefined, 100, 100)).toBeNull();
    expect(focusPosition(500, -5, 100, 100)).toBe('100% 0%');
  });
});
