import { groupOf, NOT_FILLED } from './grouping.util.js';

describe('groupOf', () => {
  const g = {
    groups: [
      { name: 'Granite', contains: ['alaska', 'azul'] },
      { name: 'Egyptian', contains: ['galala'] },
    ],
    otherName: 'Italian',
  };
  it('first group with a matching word, any case', () => {
    expect(groupOf(g, 'ALASKA White')).toBe('Granite');
    expect(groupOf(g, 'galala beige')).toBe('Egyptian');
  });
  it('everything else and blanks', () => {
    expect(groupOf(g, 'Botticino')).toBe('Italian');
    expect(groupOf({ ...g, otherName: null }, 'Botticino')).toBeNull();
    expect(groupOf(g, '  ')).toBe(NOT_FILLED);
  });
});
