import type { OpsFieldDefinition } from '../../../core/database/schema/operations.js';
import {
  answersOutsideFields,
  fieldsForViewer,
  hiddenAnswers,
  snapshotWithNewQuestions,
} from './field-audience.util.js';

const fields: OpsFieldDefinition[] = [
  { key: 'block_no', label: 'Block no', type: 'text' },
  {
    key: 'weight',
    label: 'Weight',
    type: 'number',
    required: true,
    visibleTo: { mode: 'users', userIds: ['u1'] },
  },
  {
    key: 'polish',
    label: 'Polish',
    type: 'group',
    visibleTo: { mode: 'users', userIds: ['u2'] },
    fields: [{ key: 'gloss', label: 'Gloss', type: 'integer' }],
  },
];

describe('fieldsForViewer', () => {
  it('gives each worker only their questions plus the shared ones', () => {
    expect(fieldsForViewer(fields, 'agent', 'u1').map((f) => f.key)).toEqual([
      'block_no',
      'weight',
    ]);
    expect(fieldsForViewer(fields, 'agent', 'u2').map((f) => f.key)).toEqual([
      'block_no',
      'polish',
    ]);
  });

  it('shows every question to owner and managers', () => {
    expect(fieldsForViewer(fields, 'owner', 'x')).toHaveLength(3);
    expect(fieldsForViewer(fields, 'manager', 'x')).toHaveLength(3);
  });

  it('hides a question picked for nobody from workers', () => {
    const none: OpsFieldDefinition[] = [
      {
        key: 'a',
        label: 'A',
        type: 'text',
        visibleTo: { mode: 'users', userIds: [] },
      },
    ];
    expect(fieldsForViewer(none, 'agent', 'u1')).toEqual([]);
  });

  it('filters nested follow-up questions too', () => {
    const nested: OpsFieldDefinition[] = [
      {
        key: 'ok',
        label: 'OK?',
        type: 'boolean',
        fields: [
          {
            key: 'why',
            label: 'Why',
            type: 'text',
            visibleTo: { mode: 'users', userIds: ['u2'] },
          },
        ],
      },
    ];
    expect(fieldsForViewer(nested, 'agent', 'u1')[0].fields).toEqual([]);
  });
});

describe('hiddenAnswers', () => {
  it('keeps answers a worker cannot see, including units and repeat slots', () => {
    const prev = {
      block_no: 'B1',
      weight: 12,
      weight__unit: 'ton',
      gloss_1: 80,
      gloss_2: 85,
      __repeat_polish: 2,
    };
    expect(hiddenAnswers(fields, prev, 'agent', 'u2')).toEqual({
      weight: 12,
      weight__unit: 'ton',
    });
    expect(hiddenAnswers(fields, prev, 'agent', 'u1')).toEqual({
      gloss_1: 80,
      gloss_2: 85,
      __repeat_polish: 2,
    });
  });

  it('keeps nothing for managers', () => {
    expect(hiddenAnswers(fields, { weight: 1 }, 'manager', 'x')).toEqual({});
  });
});

describe('editing an old slip', () => {
  const f = (key: string, extra: Partial<OpsFieldDefinition> = {}) =>
    ({ key, label: key, type: 'text', ...extra }) as OpsFieldDefinition;

  it('checks questions added after the slip was filled', () => {
    const merged = snapshotWithNewQuestions(
      [f('block_number'), f('quality')],
      [f('block_number'), f('block_quality'), f('factory_name')],
    );
    expect(merged.map((x) => x.key)).toEqual([
      'block_number',
      'quality',
      'block_quality',
      'factory_name',
    ]);
  });

  it('checks questions nested under an old question and its new units', () => {
    const merged = snapshotWithNewQuestions(
      [
        f('resin', { type: 'number' }),
        f('pipe', { type: 'number', unit: 'meter, mm' }),
      ],
      [
        f('resin', {
          type: 'number',
          unit: 'Kg,Gram',
          fields: [f('hardener', { type: 'number', unit: 'Kg,Gram' })],
        }),
        f('pipe', { type: 'number', unit: 'kg, Meter' }),
        f('box', { type: 'group', fields: [f('resin'), f('qty')] }),
      ],
    );
    expect(merged.map((x) => x.key)).toEqual(['resin', 'pipe', 'box']);
    expect(merged[0].unit).toBe('Kg, Gram');
    expect(merged[0].fields?.map((x) => x.key)).toEqual(['hardener']);
    expect(merged[1].unit).toBe('meter, mm, kg');
    // A key the slip already has is not checked twice.
    expect(merged[2].fields?.map((x) => x.key)).toEqual(['qty']);
  });

  it('keeps answers under keys no question owns', () => {
    const kept = answersOutsideFields(
      [f('length'), f('rows', { type: 'group', fields: [f('qty')] })],
      {
        length: 5,
        length__unit: 'inch',
        qty_1: 2,
        __repeat_rows: 1,
        old_quality: 'Silvia',
        next_assignee_x: 'u1',
      },
    );
    expect(kept).toEqual({ old_quality: 'Silvia' });
  });
});
