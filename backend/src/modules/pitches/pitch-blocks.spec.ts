import { PitchBlockError, cleanPitchBlocks, cleanPitchTheme, describePitchBlocks, mergePitchBlocks, pitchSlug } from './pitch-blocks.js';

describe('pitch blocks', () => {
  it('keeps known fields, drops the rest, cuts texts and gives unique ids', () => {
    const out = cleanPitchBlocks([
      { type: 'hero', id: 'Top', title: '  Fast billing  ', evil: '<script>', stats: [{ value: 38, label: 'projects', x: 1 }, 'bad'] },
      { type: 'hero', id: 'top', title: 'x'.repeat(500) },
      { type: 'calculator', items: [{ name: 'Concrete', rate: '1,200', qty: 'abc' }], adjustments: [{ label: 'GST', percent: 18, kind: 'tax' }] },
    ]);
    expect(out[0]).toEqual({ id: 'top', type: 'hero', title: 'Fast billing', stats: [{ value: '38', label: 'projects' }] });
    expect(out[1].id).toBe('hero-1');
    expect((out[1].title as string).length).toBe(200);
    expect(out[2]).toMatchObject({ id: 'calculator-1', items: [{ name: 'Concrete', rate: 1200 }], adjustments: [{ label: 'GST', percent: 18 }] });
  });

  it('rejects unknown types and unsafe links', () => {
    expect(() => cleanPitchBlocks([{ type: 'html' }])).toThrow(PitchBlockError);
    const [cta] = cleanPitchBlocks([{ type: 'cta', href: 'javascript:alert(1)' }]);
    expect(cta.href).toBeUndefined();
    const [card] = cleanPitchBlocks([{ type: 'cards', items: [{ title: 'a', href: '#demo-bill' }] }]);
    expect((card.items as any)[0].href).toBe('#demo-bill');
  });

  it('merges block edits by id, removes and reorders', () => {
    const current = cleanPitchBlocks([{ type: 'hero', id: 'top', title: 'A', subtitle: 'S' }, { type: 'text', id: 'story', title: 'B' }]);
    const merged = mergePitchBlocks(current, [{ id: 'top', title: 'A2', subtitle: null }, { id: 'faq', type: 'faq' }], ['story'], ['faq']);
    expect(cleanPitchBlocks(merged)).toEqual([{ id: 'faq', type: 'faq' }, { id: 'top', type: 'hero', title: 'A2' }]);
  });

  it('makes link slugs and checks the accent', () => {
    expect(pitchSlug('G.D. Buildtech Pvt. Ltd.')).toMatch(/^g-d-buildtech-pvt-ltd-[a-z2-9]{6}$/);
    expect(cleanPitchTheme({ accent: '#AABBCC', other: 1 })).toEqual({ accent: '#aabbcc' });
    expect(cleanPitchTheme({ accent: 'red' })).toEqual({});
    expect(describePitchBlocks()).toContain('type "calculator"');
  });
});
