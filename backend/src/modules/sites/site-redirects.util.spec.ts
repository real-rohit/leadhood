import {
  finalTarget,
  isJunkPath,
  normalizePath,
  suggestTarget,
} from './site-redirects.util.js';

describe('site redirects (G9.4)', () => {
  it('compares addresses in one form', () => {
    expect(normalizePath('https://old.example.com/About-Us/?ref=x#top')).toBe(
      '/about-us',
    );
    expect(normalizePath('products//italian%20marble/')).toBe(
      '/products/italian marble',
    );
    expect(normalizePath('/')).toBe('/');
    expect(normalizePath('')).toBeNull();
    expect(normalizePath(`/${'a'.repeat(400)}`)).toBeNull();
    expect(normalizePath('/a<script>')).toBeNull();
  });

  it('ignores scanners', () => {
    expect(isJunkPath('/wp-login.php')).toBe(true);
    expect(isJunkPath('/.env')).toBe(true);
    expect(isJunkPath('/admin/config')).toBe(true);
    expect(isJunkPath('/products/kota-stone')).toBe(false);
  });

  it('suggests the live page an old address most likely meant', () => {
    const live = ['/', '/products', '/kitchen-tops', '/blog/granite-vs-marble'];
    expect(suggestTarget('/shop/kitchen-tops', live)).toBe('/kitchen-tops');
    expect(suggestTarget('/granite-vs-marble-guide', live)).toBe(
      '/blog/granite-vs-marble',
    );
    expect(suggestTarget('/careers', live)).toBeNull();
  });

  it('follows chains and refuses loops', () => {
    const map = new Map([
      ['/a', '/b'],
      ['/b', '/c'],
      ['/x', '/y'],
      ['/y', '/x'],
    ]);
    expect(finalTarget('/a', map)).toBe('/c');
    expect(finalTarget('/x', map)).toBeNull();
    expect(finalTarget('/nope', map)).toBeNull();
  });
});
