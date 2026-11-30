import { checkStageExitCriteria } from './propose-stage-change.gate.js';

describe('checkStageExitCriteria', () => {
  it('allows the move when there are no exit criteria', () => {
    expect(checkStageExitCriteria([], { anything: 'x' })).toEqual({ allowed: true });
    expect(checkStageExitCriteria(null, {})).toEqual({ allowed: true });
    expect(checkStageExitCriteria(undefined, undefined)).toEqual({ allowed: true });
  });

  it('allows the move when every criterion has a truthy fact', () => {
    const result = checkStageExitCriteria(
      [
        { key: 'property_type', label: 'Product type known' },
        { key: 'quantity', label: 'Quantity known' },
      ],
      { property_type: 'marble', quantity: '2000 sqft' },
    );
    expect(result.allowed).toBe(true);
  });

  it('blocks the move and names the missing facts', () => {
    const result = checkStageExitCriteria(
      [
        { key: 'property_type', label: 'Product type known' },
        { key: 'quantity', label: 'Quantity known' },
      ],
      { property_type: 'marble' },
    );
    expect(result.allowed).toBe(false);
    expect(result.missingCriteria).toEqual([{ key: 'quantity', label: 'Quantity known' }]);
    expect(result.reason).toContain('Quantity known');
  });

  it('treats empty string, null, undefined, and false as missing', () => {
    const criteria = [{ key: 'k', label: 'K' }];
    expect(checkStageExitCriteria(criteria, { k: '' }).allowed).toBe(false);
    expect(checkStageExitCriteria(criteria, { k: null }).allowed).toBe(false);
    expect(checkStageExitCriteria(criteria, {}).allowed).toBe(false);
    expect(checkStageExitCriteria(criteria, { k: false }).allowed).toBe(false);
  });

  it('treats 0 and non-empty string as satisfied (not falsy-blocked)', () => {
    const criteria = [{ key: 'k', label: 'K' }];
    expect(checkStageExitCriteria(criteria, { k: 0 }).allowed).toBe(true);
    expect(checkStageExitCriteria(criteria, { k: 'yes' }).allowed).toBe(true);
  });

  it('missing facts entirely blocks with all criteria named', () => {
    const criteria = [
      { key: 'a', label: 'A' },
      { key: 'b', label: 'B' },
    ];
    const result = checkStageExitCriteria(criteria, null);
    expect(result.allowed).toBe(false);
    expect(result.missingCriteria).toHaveLength(2);
  });
});
