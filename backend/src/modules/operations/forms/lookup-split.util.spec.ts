import { autoSpawnFieldMap, overlaySpawnPayload, presetPieceBlockNumber, lookupSplitShouldRun } from './lookup-split.util.js';

describe('lookup split', () => {
  it('presets A then B from the parent block number', () => {
    expect(presetPieceBlockNumber('7/2343', 1)).toBe('7/2343-A');
    expect(presetPieceBlockNumber('7/2343', 2)).toBe('7/2343-B');
    expect(presetPieceBlockNumber('7/2343-A', 3)).toBe('7/2343-C');
  });

  it('copies parent identity, overlays piece sizes, does not keep parent dimensions', () => {
    const child = overlaySpawnPayload(
      { block_number: '7/2343', quality: 'Tiger', length: 90, width: 70, height: 45 },
      { piece_number: '7/2343-A', piece_length: 40, piece_width: 30 },
      {
        numberFromKey: 'piece_number',
        numberToKey: 'block_number',
        fieldMap: { piece_length: 'length', piece_width: 'width' },
        clearKeys: ['length', 'width', 'height'],
      },
    );
    expect(child.block_number).toBe('7/2343-A');
    expect(child.quality).toBe('Tiger');
    expect(child.length).toBe(40);
    expect(child.width).toBe(30);
    expect(child.height).toBeUndefined();
  });

  it('does not copy parent L/W/H onto A/B when piece sizes were not mapped', () => {
    const child = overlaySpawnPayload(
      { block_number: 'DEV-02', quality: 'Alaska', length: 110, width: 70, height: 45, marka: 'MARK-B' },
      { piece_number: 'DEV-02-A' },
      {
        numberFromKey: 'piece_number',
        numberToKey: 'block_number',
        clearKeys: ['length', 'width', 'height'],
      },
    );
    expect(child.block_number).toBe('DEV-02-A');
    expect(child.quality).toBe('Alaska');
    expect(child.marka).toBe('MARK-B');
    expect(child.length).toBeUndefined();
    expect(child.width).toBeUndefined();
    expect(child.height).toBeUndefined();
  });

  it('runs hide/spawn only when lookupSplitIf matches', () => {
    const field = {
      key: 'block',
      label: 'Block',
      type: 'lookup' as const,
      lookupRetireOnSubmit: true,
      lookupSpawnPieces: true,
      lookupSplitIf: { field: 'center_cut', op: 'eq' as const, value: 'Haan' },
    };
    expect(lookupSplitShouldRun(field, { center_cut: 'Haan' })).toBe(true);
    expect(lookupSplitShouldRun(field, { center_cut: 'Nahi' })).toBe(false);
    expect(lookupSplitShouldRun(field, {})).toBe(false);
    expect(
      lookupSplitShouldRun(
        { ...field, lookupSplitIf: { field: 'center_cut', op: 'truthy' } },
        { center_cut: 70 },
      ),
    ).toBe(false);
    expect(
      lookupSplitShouldRun(
        { ...field, lookupSplitIf: { field: 'center_cut', op: 'truthy', value: 'yes' } },
        { center_cut: false },
      ),
    ).toBe(false);
    expect(
      lookupSplitShouldRun(
        { ...field, lookupSplitIf: { field: 'center_cut', op: 'truthy' } },
        { center_cut: 'No' },
      ),
    ).toBe(false);
    expect(
      lookupSplitShouldRun(
        { ...field, lookupSplitIf: { field: 'center_cut', op: 'truthy' } },
        { center_cut: true },
      ),
    ).toBe(true);
    expect(
      lookupSplitShouldRun(
        { ...field, lookupSplitIf: { field: 'center_cut', op: 'eq', value: 'Yes' } },
        { center_cut: true },
      ),
    ).toBe(true);
    expect(
      lookupSplitShouldRun(
        { ...field, lookupSplitIf: { field: 'Center Cut', op: 'truthy' } },
        { new_field_12: false },
        [{ key: 'new_field_12', label: 'Center Cut', type: 'boolean' }],
      ),
    ).toBe(false);
  });

  it('lines piece-row questions up with register questions of the same name', () => {
    const map = autoSpawnFieldMap(
      [
        { key: 'p_no', label: 'Hisse ka block number', type: 'text' },
        { key: 'p_len', label: 'Length', type: 'number' },
        { key: 'p_w', label: 'weight', type: 'text' },
        { key: 'p_x', label: 'Not in register', type: 'text' },
      ] as any,
      [
        { key: 'block_number', label: 'Block Number', type: 'text' },
        { key: 'length', label: 'length', type: 'number' },
        { key: 'weight', label: 'Weight', type: 'text' },
      ] as any,
      ['p_no', 'block_number'],
    );
    expect(map).toEqual({ p_len: 'length', p_w: 'weight' });
  });
});
