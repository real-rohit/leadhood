/**
 * Real surroundings without pasting the satellite picture: Gemini reads a north-up satellite square around the plot
 * and returns where the roads run (centre lines + width), trees, parks / lawns and empty plots, as 0–1000 image
 * coordinates; the 3D view generates asphalt, footpaths, trees and grass from them. Prompt / schema live here;
 * `cleanSurroundings` clamps the answer.
 */

const PT = { type: 'ARRAY', items: { type: 'NUMBER' } };
const POLY = { type: 'ARRAY', items: PT };

export const SURROUNDINGS_SCHEMA = {
  type: 'OBJECT',
  properties: {
    roads: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: { points: POLY, width_m: { type: 'NUMBER' }, kind: { type: 'STRING', enum: ['main', 'street', 'lane'] } },
        required: ['points', 'width_m', 'kind'],
      },
    },
    trees: { type: 'ARRAY', items: PT },
    parks: { type: 'ARRAY', items: POLY },
    empty_plots: { type: 'ARRAY', items: POLY },
  },
  required: ['roads', 'trees', 'parks', 'empty_plots'],
};

export const surroundingsPrompt = (metres: number) =>
  `This is a north-up satellite image of an Indian neighbourhood, ${Math.round(metres)} m wide and ${Math.round(metres)} m tall; ` +
  'the plot we design for is exactly in the centre. Map what is around it so it can be rebuilt in 3D. Return JSON only. ' +
  'All points are [y, x] normalized 0-1000 within this image (y down, x right).\n' +
  '- roads: every road or street you can see (paved or not), as centre lines following its course (2–12 points each, ' +
  'split at junctions), with width_m (lanes 3–5, streets 5–9, main roads 9–20) and kind.\n' +
  '- trees: the centre of each clearly visible tree crown (at most 80).\n' +
  '- parks: lawns, gardens, fields and other green open areas, as polygons (at most 12).\n' +
  '- empty_plots: vacant / bare land plots without a building, as polygons (at most 20).\n' +
  'Do not include buildings (they come from another source).';

export type SurroundingsAnswer = {
  roads: { pts: [number, number][]; width: number; kind: 'main' | 'street' | 'lane' }[];
  trees: [number, number][];
  parks: [number, number][][];
  emptyPlots: [number, number][][];
};

const pt = (v: unknown): [number, number] | null => {
  if (!Array.isArray(v) || v.length < 2) return null;
  const y = Number(v[0]), x = Number(v[1]);
  return Number.isFinite(x) && Number.isFinite(y) ? [Math.min(1000, Math.max(0, y)), Math.min(1000, Math.max(0, x))] : null;
};
const line = (v: unknown, max: number) => (Array.isArray(v) ? v.map(pt).filter((p): p is [number, number] => !!p).slice(0, max) : []);

/** Gemini's answer made safe: points clamped to the image, sizes and counts bounded. */
export function cleanSurroundings(d: Record<string, unknown>): SurroundingsAnswer {
  const arr = (v: unknown, max: number) => (Array.isArray(v) ? v.slice(0, max) : []);
  return {
    roads: arr(d.roads, 30).map(r => {
      const o = (r ?? {}) as Record<string, unknown>, w = Number(o.width_m);
      const kind = (['main', 'street', 'lane'] as const).find(k => k === o.kind) ?? 'street';
      return { pts: line(o.points, 16), width: Number.isFinite(w) ? Math.min(20, Math.max(3, w)) : 6, kind };
    }).filter(r => r.pts.length >= 2),
    trees: arr(d.trees, 80).map(pt).filter((p): p is [number, number] => !!p),
    parks: arr(d.parks, 12).map(p => line(p, 24)).filter(p => p.length >= 3),
    emptyPlots: arr(d.empty_plots, 20).map(p => line(p, 16)).filter(p => p.length >= 3),
  };
}
