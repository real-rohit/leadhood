import {
  evaluateNextRules,
  stepPathAhead,
  validateNextRules,
} from './rules.util.js';
import type { ProcessNextRule } from '../../../core/database/schema/task_engine.js';

const BLADE = 'form-blade';
const WIRE = 'form-wire';

describe('evaluateNextRules', () => {
  const gantry: ProcessNextRule[] = [
    { when: { field: 'next_action', op: 'eq', value: 'Tenex' }, go: 'tenex' },
    { when: { field: 'next_action', op: 'eq', value: 'Vaccum' }, go: 'vacuum' },
    {
      when: { field: 'next_action', op: 'eq', value: 'Dressing' },
      go: 'dressing',
    },
    { when: null, go: 'tenex' },
  ];

  it('routes Gantry by the Next Action answer, case-insensitively', () => {
    expect(
      evaluateNextRules(gantry, {
        formId: 'g',
        payload: { next_action: 'vaccum' },
      }),
    ).toBe('vacuum');
    expect(
      evaluateNextRules(gantry, {
        formId: 'g',
        payload: { next_action: 'Dressing' },
      }),
    ).toBe('dressing');
  });

  it('falls back to the default rule on skip (no payload)', () => {
    expect(evaluateNextRules(gantry, { formId: null, payload: null })).toBe(
      'tenex',
    );
  });

  it('routes a two-form step by which form was submitted', () => {
    const cutting: ProcessNextRule[] = [
      { when: { formId: WIRE }, go: 'fiber_italian' },
      { when: { formId: BLADE }, go: 'fiber_alaska' },
      { when: null, go: 'fiber_alaska' },
    ];
    expect(evaluateNextRules(cutting, { formId: WIRE, payload: {} })).toBe(
      'fiber_italian',
    );
    expect(evaluateNextRules(cutting, { formId: BLADE, payload: {} })).toBe(
      'fiber_alaska',
    );
  });

  it('treats legacy options via "in" (10 Blade counts as Alaska)', () => {
    const rules: ProcessNextRule[] = [
      {
        when: {
          field: 'machine',
          op: 'in',
          value: ['21 Blade', '14 Blade', '10 Blade'],
        },
        go: 'fiber_alaska',
      },
      { when: null, go: 'fiber_italian' },
    ];
    expect(
      evaluateNextRules(rules, {
        formId: 'c',
        payload: { machine: '10 Blade' },
      }),
    ).toBe('fiber_alaska');
    expect(
      evaluateNextRules(rules, { formId: 'c', payload: { machine: 'Wire' } }),
    ).toBe('fiber_italian');
  });

  it('reads { label, value } answers and arrays', () => {
    const rules: ProcessNextRule[] = [
      { when: { field: 'destination', value: 'Customer' }, go: 'dispatch' },
    ];
    expect(
      evaluateNextRules(rules, {
        formId: 'x',
        payload: { destination: { value: 'Customer' } },
      }),
    ).toBe('dispatch');
    expect(
      evaluateNextRules(rules, {
        formId: 'x',
        payload: { destination: ['customer'] },
      }),
    ).toBe('dispatch');
  });

  it('returns null when nothing matches and there is no default', () => {
    const rules: ProcessNextRule[] = [
      { when: { field: 'destination', value: 'Customer' }, go: 'dispatch' },
    ];
    expect(
      evaluateNextRules(rules, {
        formId: 'x',
        payload: { destination: 'Warehouse' },
      }),
    ).toBeNull();
  });

  it('supports truthy / falsy', () => {
    const rules: ProcessNextRule[] = [
      { when: { field: 'center_cut', op: 'truthy' }, go: 'cutting' },
      { when: null, go: '@stop' },
    ];
    expect(
      evaluateNextRules(rules, { formId: 'd', payload: { center_cut: true } }),
    ).toBe('cutting');
    expect(
      evaluateNextRules(rules, {
        formId: 'd',
        payload: { center_cut: 'nahi' },
      }),
    ).toBe('@stop');
  });
});

describe('validateNextRules', () => {
  it('accepts a clean rule list', () => {
    const rules: ProcessNextRule[] = [
      { when: { formId: WIRE }, go: 'fiber_italian' },
      { when: null, go: '@end' },
    ];
    expect(validateNextRules(rules, ['fiber_italian'], [WIRE])).toEqual([]);
  });

  it('flags unknown steps, foreign forms, and rules after the default', () => {
    const rules: ProcessNextRule[] = [
      { when: null, go: 'nowhere' },
      { when: { formId: 'other' }, go: 'grinding' },
    ];
    const errors = validateNextRules(rules, ['grinding'], [WIRE]);
    expect(errors).toHaveLength(3);
  });
});

describe('stepPathAhead', () => {
  const chain = [
    { key: 'tenex', nextRules: [{ when: null, go: 'dressing' }] },
    { key: 'dressing', nextRules: [{ when: null, go: 'cutting' }] },
    {
      key: 'cutting',
      nextRules: [
        { when: { formId: 'w' }, go: 'fiber_italian' },
        { when: null, go: 'fiber_alaska' },
      ],
    },
    { key: 'fiber_alaska', nextRules: [{ when: null, go: 'grinding' }] },
    { key: 'fiber_italian', nextRules: [{ when: null, go: 'sample_pic' }] },
    { key: 'grinding', nextRules: [{ when: null, go: 'resin' }] },
    { key: 'sample_pic', nextRules: [{ when: null, go: 'resin' }] },
    { key: 'resin', nextRules: [{ when: null, go: '@end' }] },
  ] as { key: string; nextRules: ProcessNextRule[] }[];

  it('finds the steps between the open task and a later form', () => {
    expect(stepPathAhead(chain, 'tenex', 'grinding')).toEqual([
      'tenex',
      'dressing',
      'cutting',
      'fiber_alaska',
      'grinding',
    ]);
  });

  it('returns null for an earlier step or the same step', () => {
    expect(stepPathAhead(chain, 'grinding', 'tenex')).toBeNull();
    expect(stepPathAhead(chain, 'resin', 'resin')).toBeNull();
  });

  it('does not cross into the other branch', () => {
    expect(stepPathAhead(chain, 'fiber_alaska', 'sample_pic')).toBeNull();
  });
});
