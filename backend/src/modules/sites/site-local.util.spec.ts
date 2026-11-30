import {
  cleanCity,
  cleanFaqs,
  localQuality,
  localRoute,
  localSlug,
} from './site-local.util.js';

const words = (n: number, seed: string) =>
  Array.from({ length: n }, (_, i) => `${seed}${i}`).join(' ');

describe('local pages (G9.5)', () => {
  it('names and routes', () => {
    expect(cleanCity('  new   delhi ')).toBe('New Delhi');
    expect(cleanCity('a|b')).toBeNull();
    expect(cleanCity('123')).toBeNull();
    expect(localSlug('Jaipur', 'Statuario Marble')).toBe(
      'jaipur/statuario-marble',
    );
    expect(localSlug('New Delhi', null)).toBe('new-delhi');
    expect(localRoute('/in')).toEqual({ kind: 'list' });
    expect(localRoute('/in/jaipur/statuario-marble')).toEqual({
      kind: 'page',
      slug: 'jaipur/statuario-marble',
    });
    expect(localRoute('/blog/x')).toBeNull();
  });

  it('keeps thin, unproven or copied pages out of Google', () => {
    const empty = {
      intro: 'We deliver here.',
      localWork: '',
      deliveryNote: '',
      faqs: [],
    };
    expect(
      localQuality(
        { ...empty, city: 'Jaipur' },
        { enquiries: 0, customers: 0 },
        [],
      ).issues.map((i) => i.kind),
    ).toEqual(['few_words', 'no_local_proof']);

    const jaipur = {
      city: 'Jaipur',
      intro: `Jaipur ${words(70, 'pinkcity')}`,
      localWork: `Jaipur ${words(25, 'malviya')}`,
      deliveryNote: '',
      faqs: [],
    };
    expect(
      localQuality(jaipur, { enquiries: 3, customers: 0 }, []),
    ).toMatchObject({ indexable: true });
    // The same words with another city name: a copy.
    const ajmer = {
      ...jaipur,
      city: 'Ajmer',
      intro: jaipur.intro.replace('Jaipur', 'Ajmer'),
      localWork: jaipur.localWork.replace('Jaipur', 'Ajmer'),
    };
    expect(
      localQuality(ajmer, { enquiries: 0, customers: 2 }, [
        { ...jaipur, title: 'Statuario in Jaipur' },
      ]).issues,
    ).toEqual([{ kind: 'copy_of', title: 'Statuario in Jaipur', overlap: 1 }]);
  });

  it('cleans answers', () => {
    expect(
      cleanFaqs([
        { q: ' Do you deliver? ', a: 'Yes, in 3 days.' },
        { q: 'x' },
        'junk',
      ]),
    ).toEqual([{ q: 'Do you deliver?', a: 'Yes, in 3 days.' }]);
  });
});
