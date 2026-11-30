import type { OpsFieldDefinition } from '../../../core/database/schema/operations.js';
import {
  entryProblems,
  findOutliers,
  fixedPayload,
  onOldVersion,
  scaled,
} from './data-health.util.js';

const fields = [
  { key: 'block_number', type: 'text', label: 'Block Number' },
  { key: 'weight', type: 'number', label: 'Weight', unit: 'ton, quintal, kg' },
  { key: 'pieces', type: 'integer', label: 'Pieces' },
  { key: 'category', type: 'select', label: 'Category', options: ['A', 'B'] },
] as OpsFieldDefinition[];

describe('form data health', () => {
  it('an entry saved with other questions is on an old version', () => {
    expect(onOldVersion(fields, fields)).toBe(false);
    expect(onOldVersion(fields.slice(0, 2), fields)).toBe(true);
    const retyped = fields.map((f) =>
      f.key === 'weight' ? { ...f, type: 'text' as const } : f,
    );
    expect(onOldVersion(retyped, fields)).toBe(true);
  });

  it('finds number text, missing units and removed answers', () => {
    const p = entryProblems(
      { block_number: '7/2242', weight: '13.685', pieces: 'approx 4', old_q: 'x' },
      fields,
    );
    expect(p.textNumbers).toEqual([
      { key: 'weight', value: '13.685', number: 13.685 },
      { key: 'pieces', value: 'approx 4', number: null },
    ]);
    expect(p.missingUnits).toEqual(['weight']);
    expect(p.orphanKeys).toEqual(['old_q']);
  });

  it('fixes number text and fills the first unit, leaves the rest', () => {
    expect(
      fixedPayload({ weight: '1,234.5', pieces: '3.9', note: 'kept' }, fields),
    ).toEqual({
      weight: 1234.5,
      weight__unit: 'ton',
      pieces: 3,
      note: 'kept',
    });
    // A picked unit is kept.
    expect(fixedPayload({ weight: 5, weight__unit: 'kg' }, fields)).toEqual({
      weight: 5,
      weight__unit: 'kg',
    });
  });

  it('flags a kg value in a ton question with factor 1000', () => {
    const rows = [12, 13.5, 14, 15, 16, 17.2, 18, 19, 20, 18670].map((w, i) => ({
      id: `s${i}`,
      payload: { weight: w, weight__unit: 'ton' } as Record<string, unknown>,
    }));
    const out = findOutliers(rows, fields);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ submissionId: 's9', key: 'weight', factor: 1000 });
    expect(scaled(18670, 1000)).toBe(18.67);
  });

  it('needs enough answers before calling anything odd', () => {
    const rows = [12, 18670].map((w, i) => ({ id: `s${i}`, payload: { weight: w } }));
    expect(findOutliers(rows, fields)).toEqual([]);
  });
});
