import { cleanSurroundings } from './vastu-surroundings.js';

describe('cleanSurroundings', () => {
  it('keeps roads with 2+ points, clamps points and widths, bounds counts', () => {
    const s = cleanSurroundings({
      roads: [{ points: [[10, 20], [1200, -5]], width_m: 50, kind: 'highway' }, { points: [[1, 1]], width_m: 5, kind: 'lane' }],
      trees: [[500, 500], ['x', 1], [300]],
      parks: [[[0, 0], [0, 100], [100, 100]], [[0, 0]]],
      empty_plots: 'nope',
    });
    expect(s.roads).toEqual([{ pts: [[10, 20], [1000, 0]], width: 20, kind: 'street' }]);
    expect(s.trees).toEqual([[500, 500]]);
    expect(s.parks).toHaveLength(1);
    expect(s.emptyPlots).toEqual([]);
  });
});
