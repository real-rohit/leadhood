import { textOf } from './text-of.util.js';

describe('textOf', () => {
  it('keeps scalars and never prints [object Object]', () => {
    expect(textOf('a')).toBe('a');
    expect(textOf(12)).toBe('12');
    expect(textOf(false)).toBe('false');
    expect(textOf(null)).toBe('');
    expect(textOf(undefined)).toBe('');
    expect(textOf(['x', 2])).toBe('x, 2');
    expect(textOf({ value: 'Makrana' })).toBe('Makrana');
    expect(textOf({ a: 1 })).toBe('{"a":1}');
  });
});
