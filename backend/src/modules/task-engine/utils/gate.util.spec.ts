import {
  describeCondition,
  normalizeGate,
  readGate,
  unmetGate,
  verifyRefusal,
} from './gate.util.js';

describe('step gate ("done when")', () => {
  const gate = readGate({
    gate: {
      on: true,
      all: [{ field: 'dispatched', op: 'gte', valueField: 'qty' }],
    },
  });

  it('keeps a partly dispatched order open, closes on the last delivery', () => {
    expect(unmetGate(gate, { qty: 30000, dispatched: 12000 })).toHaveLength(1);
    expect(unmetGate(gate, { qty: 30000, dispatched: 30000 })).toHaveLength(0);
    expect(unmetGate(gate, { qty: '30,000', dispatched: 31000 })).toHaveLength(
      0,
    );
  });

  it('a missing total never passes a comparison', () => {
    expect(unmetGate(gate, { qty: 30000 })).toHaveLength(1);
  });

  it('fixed values, eq on text, truthy', () => {
    const g = normalizeGate({
      on: true,
      all: [
        { field: 'left', op: 'lte', value: 0 },
        { field: 'status', op: 'eq', value: 'Verified' },
        { field: 'proof', op: 'truthy' },
      ],
    });
    expect(
      unmetGate(g, { left: 0, status: 'verified', proof: [{ a: 1 }] }),
    ).toEqual([]);
    expect(
      unmetGate(g, { left: 5, status: 'verified', proof: 'x' }),
    ).toHaveLength(1);
  });

  it('refuses a broken rule and off = null', () => {
    expect(() =>
      normalizeGate({ on: true, all: [{ field: 'x', op: 'gte' }] }),
    ).toThrow(/needs a value/);
    expect(normalizeGate({ on: false, all: [] })).toBeNull();
  });

  it('describes what is still missing', () => {
    expect(
      describeCondition(
        { field: 'dispatched', op: 'gte', valueField: 'qty' },
        { qty: 30000, dispatched: 12000 },
      ),
    ).toBe('dispatched 12000 ≥ qty 30000');
  });
});

describe('verify step', () => {
  const v = {
    on: true as const,
    userIds: ['acc'],
    roles: [] as never[],
    notSameAsStepKey: null,
  };
  it('only the chosen verifier, never the proof filler', () => {
    expect(verifyRefusal(v, { userId: 'sales', role: 'agent' }, 'sales')).toBe(
      'not_verifier',
    );
    expect(verifyRefusal(v, { userId: 'acc', role: 'agent' }, 'acc')).toBe(
      'same_person',
    );
    expect(
      verifyRefusal(v, { userId: 'acc', role: 'agent' }, 'sales'),
    ).toBeNull();
  });
  it('none chosen = owners and admins', () => {
    const open = { ...v, userIds: [] };
    expect(
      verifyRefusal(open, { userId: 'o', role: 'owner' }, 'sales'),
    ).toBeNull();
    expect(verifyRefusal(open, { userId: 'm', role: 'manager' }, 'sales')).toBe(
      'not_verifier',
    );
  });
});
