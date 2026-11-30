// Floor laying patterns (Leadhood only): the tiles / planks of one repeat of a pattern, in metres. The 3D view draws
// them as grout lines over the stone; the BOQ adds the pattern's cutting wastage.

export type LayPattern = 'straight' | 'diagonal' | 'brick' | 'herringbone';

/** How a room's floor is laid: pattern, tile size (metres, a × b; herringbone uses planks of the short side × 2), grout. */
export interface FloorLaying {
  pattern: LayPattern;
  tile: [number, number];
  /** Joint width, mm (0 = seamless slabs). */
  groutMm: number;
  groutTone: 'light' | 'dark';
}

/** Common Indian sizes, metres: 2×2 ft, 2×4 ft, 4×4 ft, 4×8 ft slab, 6"×36" plank. */
export const TILE_SIZES: { key: string; tile: [number, number] }[] = [
  { key: '2x2', tile: [0.6, 0.6] },
  { key: '2x4', tile: [0.6, 1.2] },
  { key: '4x4', tile: [1.2, 1.2] },
  { key: '4x8', tile: [1.2, 2.4] },
  { key: 'plank', tile: [0.15, 0.9] },
];

export const LAYING_DEFAULT: FloorLaying = { pattern: 'straight', tile: [0.6, 1.2], groutMm: 2, groutTone: 'light' };

/** Extra cutting wastage of a pattern, % (on top of the usual wastage). */
export const PATTERN_WASTAGE: Record<LayPattern, number> = { straight: 0, brick: 2, diagonal: 8, herringbone: 10 };

/** Angle the pattern is laid at, radians (diagonal and herringbone at 45°). */
export const patternAngle = (p: LayPattern) => (p === 'diagonal' || p === 'herringbone' ? Math.PI / 4 : 0);

/**
 * One repeat of the pattern: its size [pw, ph] and the tiles [x, y, w, h] that touch it (a tile running over the
 * edge continues in the next repeat, so tiles are listed with their full size and may stick out).
 */
export function patternTiles(l: Pick<FloorLaying, 'pattern' | 'tile'>): { period: [number, number]; tiles: [number, number, number, number][] } {
  const [a, b] = l.tile;
  if (l.pattern === 'brick') {
    // Running bond: rows of a × b, every other row shifted by half a tile.
    return { period: [a, 2 * b], tiles: [[0, 0, a, b], [-a / 2, b, a, b], [a / 2, b, a, b]] };
  }
  if (l.pattern === 'herringbone') {
    // Planks u × 2u. Pairs (H, V) step (u, u) along the diagonal; strips repeat every (2u, −2u), so a 4u square repeats.
    const u = Math.min(a, b), out: [number, number, number, number][] = [];
    for (let s = -2; s <= 2; s++) {
      for (let n = -6; n <= 6; n++) {
        const x = (n + 2 * s) * u, y = (n - 2 * s) * u;
        for (const t of [[x, y, 2 * u, u], [x, y + u, u, 2 * u]] as [number, number, number, number][]) {
          if (t[0] < 4 * u && t[0] + t[2] > 0 && t[1] < 4 * u && t[1] + t[3] > 0) out.push(t);
        }
      }
    }
    return { period: [4 * u, 4 * u], tiles: out };
  }
  // Straight and diagonal (the same grid, laid at 45°).
  return { period: [a, b], tiles: [[0, 0, a, b]] };
}

/** Area of the tiles inside one repeat (equals the repeat's area when the pattern covers it exactly once). */
export function coveredArea(p: { period: [number, number]; tiles: [number, number, number, number][] }): number {
  const [pw, ph] = p.period;
  return p.tiles.reduce((s, [x, y, w, h]) => s + Math.max(0, Math.min(x + w, pw) - Math.max(x, 0)) * Math.max(0, Math.min(y + h, ph) - Math.max(y, 0)), 0);
}
