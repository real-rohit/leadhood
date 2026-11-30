import {
  matchNurtureSegment,
  slugifyImportSegment,
  summarizeImportSegmentLabels,
  uniqueImportSegmentSlug,
} from './import-segment.util.js';

describe('import-segment.util', () => {
  const catalog = [
    { id: '1', slug: 'home-buyer', label: 'Home buyer' },
    { id: '2', slug: 'dukandar', label: 'Dukandar' },
  ];

  it('slugifies labels the same way vocab names usually look', () => {
    expect(slugifyImportSegment('Home buyer')).toBe('home-buyer');
    expect(slugifyImportSegment('  Dukandar  ')).toBe('dukandar');
    expect(slugifyImportSegment('Italian Marble!!')).toBe('italian-marble');
  });

  it('falls back to segment when the label has no latin letters', () => {
    expect(slugifyImportSegment('पत्थर')).toBe('segment');
  });

  it('matches existing segments by label or slug, case-insensitive', () => {
    expect(matchNurtureSegment('HOME BUYER', catalog)?.id).toBe('1');
    expect(matchNurtureSegment('home-buyer', catalog)?.id).toBe('1');
    expect(matchNurtureSegment('Dukandar', catalog)?.id).toBe('2');
    expect(matchNurtureSegment('new vertical', catalog)).toBeNull();
  });

  it('allocates a unique slug only when the base is already taken', () => {
    expect(uniqueImportSegmentSlug('Export', ['home-buyer'])).toBe('export');
    expect(uniqueImportSegmentSlug('Home buyer', ['home-buyer'])).toBe(
      'home-buyer-2',
    );
    expect(
      uniqueImportSegmentSlug('Home buyer', ['home-buyer', 'home-buyer-2']),
    ).toBe('home-buyer-3');
  });

  it('summarizes mixed / missing segments for the import result', () => {
    expect(summarizeImportSegmentLabels(['Home buyer', 'Home buyer'], null)).toBe(
      'Home buyer',
    );
    expect(summarizeImportSegmentLabels([null, null], 'Dukandar')).toBe(
      'Dukandar',
    );
    expect(summarizeImportSegmentLabels([null, null], null)).toBe('No segment');
    expect(
      summarizeImportSegmentLabels(['Home buyer', 'Dukandar'], null),
    ).toBe('Home buyer, Dukandar');
    expect(
      summarizeImportSegmentLabels(['Home buyer', null], null),
    ).toBe('Home buyer + unlabeled');
  });
});
