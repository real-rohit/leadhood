import { findSplitStep, pieceOf } from './split-request.util.js';

describe('split request', () => {
  it('reads a piece number', () => {
    expect(pieceOf('11/2020-B')).toEqual({ parent: '11/2020', letter: 'B' });
    expect(pieceOf('11/2020 - c')).toEqual({ parent: '11/2020', letter: 'C' });
    expect(pieceOf('11/2020')).toBeNull();
  });

  it('finds the step whose form makes pieces of the start form', () => {
    const steps = [
      { key: 'gantry', formIds: ['g'] },
      { key: 'off', active: false, formIds: ['d'] },
      { key: 'dressing', formIds: ['d'] },
    ];
    const forms = [
      { id: 'g', fields: [{ key: 'x', type: 'text', label: 'x' }] },
      {
        id: 'd',
        fields: [
          {
            key: 'blk',
            type: 'lookup',
            label: 'Block',
            referenceFormId: 'start',
            lookupSpawnPieces: true,
          },
        ],
      },
    ] as any;
    expect(findSplitStep(steps, forms, 'start')?.key).toBe('dressing');
    expect(findSplitStep(steps, forms, 'other')).toBeNull();
  });
});
