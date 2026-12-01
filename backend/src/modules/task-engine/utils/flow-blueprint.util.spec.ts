import { checkBlueprint, type FlowBlueprint } from './flow-blueprint.util.js';
import { STARTER_TEMPLATES } from '../seeds/order-to-dispatch.starter.js';

const base = (): FlowBlueprint => ({
  name: 'Complaints',
  description: 'test',
  forms: [
    {
      ref: '@c',
      name: 'Complaint',
      description: '',
      fields: [
        { key: 'no', label: 'No', type: 'autonumber', autoNumber: { prefix: 'C-' } },
        { key: 'qty', label: 'Qty', type: 'number' },
        { key: 'visits', label: 'Visits', type: 'rollup', rollup: { formId: '@v', linkKey: 'complaint', op: 'count' } },
      ] as any,
    },
    {
      ref: '@v',
      name: 'Visit',
      description: '',
      fields: [
        { key: 'complaint', label: 'C', type: 'lookup', referenceFormId: '@c' },
        { key: 'result', label: 'R', type: 'select', options: ['Fixed', 'No'] },
      ] as any,
    },
  ],
  chains: [
    {
      ref: '@cc',
      name: 'Complaints',
      startFormRef: '@c',
      subjectKeyField: 'no',
      subjectLabel: 'Complaint',
      infoFields: [],
      boardColumns: ['visits'],
      childChains: [],
      steps: [
        {
          key: 'visit',
          name: 'Visit',
          formRef: '@v',
          instructions: '',
          nextRules: [
            { when: { field: 'result', op: 'eq', value: 'Fixed' }, go: '@end' },
            { when: null, go: 'visit' },
          ],
          gate: { on: true, all: [{ field: 'visits', op: 'gte', value: 1 }] },
        },
      ],
    },
  ],
});

describe('checkBlueprint', () => {
  it('passes every starter and a good blueprint', () => {
    for (const s of STARTER_TEMPLATES) expect(checkBlueprint(s as any)).toEqual([]);
    expect(checkBlueprint(base())).toEqual([]);
  });

  it('catches a rollup whose link field does not point back', () => {
    const bp = base();
    (bp.forms[1].fields[0] as any).referenceFormId = '@x';
    const p = checkBlueprint(bp).map((x) => x.problem).join('|');
    expect(p).toContain('not a form here');
    expect(p).toContain('does not link to @c');
  });

  it('catches unknown next step, gate field and formula field', () => {
    const bp = base();
    const step = bp.chains[0].steps[0];
    step.nextRules = undefined;
    step.next = 'nowhere';
    step.gate = { on: true, all: [{ field: 'missing', op: 'gte', value: 1 }] };
    (bp.forms[0].fields as any).push({ key: 'left', label: 'L', type: 'formula', expression: '{qty} - {nope}' });
    const p = checkBlueprint(bp).map((x) => x.problem).join('|');
    expect(p).toContain('Next "nowhere" is not a step');
    expect(p).toContain('"Done when" uses "missing"');
    expect(p).toContain('{nope}');
  });

  it('catches verify with nobody and a bad child chain', () => {
    const bp = base();
    bp.chains[0].steps[0].verify = { on: true, roles: [], userIds: [], notSameAsStepKey: null };
    bp.chains[0].childChains = [{ formRef: '@v', chainRef: '@nope' }];
    const p = checkBlueprint(bp).map((x) => x.problem).join('|');
    expect(p).toContain('nobody who may verify');
    expect(p).toContain('Child chain "@nope"');
  });
});
