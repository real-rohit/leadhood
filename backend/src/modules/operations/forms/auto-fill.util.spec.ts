import type { OpsFieldDefinition } from '../../../core/database/schema/operations.js';
import { validateAutoFillFields } from './auto-fill.util.js';

const n = (key: string, extra: Partial<OpsFieldDefinition> = {}): OpsFieldDefinition => ({
  key,
  label: key,
  type: 'number',
  ...extra,
});

describe('validateAutoFillFields', () => {
  it('accepts a number question reading a nested number question', () => {
    expect(() =>
      validateAutoFillFields([
        { key: 'c', label: 'c', type: 'select', fields: [n('a'), n('b', { autoFill: { fromKey: 'a', percent: 50 } })] },
      ]),
    ).not.toThrow();
  });

  it.each([
    ['unknown source', [n('b', { autoFill: { fromKey: 'x', percent: 50 } })]],
    ['bad percent', [n('a'), n('b', { autoFill: { fromKey: 'a', percent: 0 } })]],
    ['itself', [n('b', { autoFill: { fromKey: 'b', percent: 50 } })]],
    ['chained', [n('a', { autoFill: { fromKey: 'c', percent: 10 } }), n('c'), n('b', { autoFill: { fromKey: 'a', percent: 50 } })]],
    ['text target', [n('a'), { key: 'b', label: 'b', type: 'text', autoFill: { fromKey: 'a', percent: 50 } } as OpsFieldDefinition]],
    [
      'other repeat scope',
      [n('a'), { key: 'g', label: 'g', type: 'group', repeatMode: 'manual', fields: [n('b', { autoFill: { fromKey: 'a', percent: 50 } })] } as OpsFieldDefinition],
    ],
  ])('rejects %s', (_name, fields) => {
    expect(() => validateAutoFillFields(fields as OpsFieldDefinition[])).toThrow();
  });
});
