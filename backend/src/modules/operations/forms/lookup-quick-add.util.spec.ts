import {
  buildQuickAddPayload,
  quickAddMatchKey,
  quickAddStorageKeys,
  readQuickAddValue,
  isSubmissionUuid,
  resolveLookupNameAnswer,
  type LookupNameCandidate,
} from './lookup-quick-add.util.js';

describe('readQuickAddValue', () => {
  it('reads the typed entry and tidies spaces', () => {
    expect(readQuickAddValue({ newValue: '  9/2500   A ' })).toBe('9/2500 A');
  });

  it('ignores normal picks and blank entries', () => {
    expect(readQuickAddValue('0b8f0a6e-1b1a-4c4f-9c2b-6c2a3f1e9d10')).toBeNull();
    expect(readQuickAddValue({ submissionId: 'abc' })).toBeNull();
    expect(readQuickAddValue({ newValue: '   ' })).toBeNull();
  });
});

describe('quickAddMatchKey', () => {
  it('matches regardless of case and extra spaces', () => {
    expect(quickAddMatchKey(' 9/2500  a ')).toBe(quickAddMatchKey('9/2500 A'));
  });
});

describe('quickAddStorageKeys', () => {
  it('finds the question and its repeat slots, not other questions', () => {
    const payload = {
      block_no: { newValue: '9/2500' },
      block_no_2: { newValue: '9/2501' },
      block_no_3: 'some-id',
      block_no_extra: { newValue: 'x' },
    };
    expect(quickAddStorageKeys('block_no', payload, new Set(['block_no']))).toEqual([
      'block_no',
      'block_no_2',
    ]);
  });
});

describe('buildQuickAddPayload', () => {
  const field = {
    key: 'block_no',
    label: 'Block No',
    type: 'lookup',
    pullAnswerFromKey: 'block_number',
    lookupQuickAdd: {
      enabled: true,
      fieldMap: { quality_name: 'block_quality', colour: 'missing_key', block_no: 'block_number' },
    },
  } as never;

  it('puts the typed value in the pulled question and copies mapped answers', () => {
    const out = buildQuickAddPayload(
      field,
      '9/2500',
      { quality_name: 'Mona Lisa', colour: 'White', block_no: { newValue: '9/2500' } },
      new Set(['block_number', 'block_quality']),
    );
    expect(out).toEqual({ block_number: '9/2500', block_quality: 'Mona Lisa' });
  });

  it('skips empty answers', () => {
    const out = buildQuickAddPayload(
      field,
      '9/2500',
      { quality_name: '' },
      new Set(['block_number', 'block_quality']),
    );
    expect(out).toEqual({ block_number: '9/2500' });
  });
});

describe('resolveLookupNameAnswer', () => {
  const AKASH = '0b8f0a6e-1b1a-4c4f-9c2b-6c2a3f1e9d10';
  const candidates: LookupNameCandidate[] = [
    { id: AKASH, name: 'Akash', aliases: ['Aakash Black', 'Sky'], active: true },
    { id: '1c8f0a6e-1b1a-4c4f-9c2b-6c2a3f1e9d11', name: 'Galaxy', aliases: [], active: true },
  ];
  const field = (quickAdd: boolean) =>
    ({
      key: 'quality',
      label: 'Quality',
      type: 'lookup',
      referenceFormId: 'f',
      pullAnswerFromKey: 'quality_name',
      lookupQuickAdd: { enabled: quickAdd, fieldMap: { colour: 'colour' } },
    }) as never;

  it('keeps a submission id as it is', () => {
    expect(resolveLookupNameAnswer(field(false), ` ${AKASH} `, [])).toEqual({
      kind: 'id',
      id: AKASH,
    });
    expect(isSubmissionUuid('Akash')).toBe(false);
  });

  it('finds an existing entry by name, ignoring case and spaces', () => {
    expect(resolveLookupNameAnswer(field(false), '  akash ', candidates)).toEqual({
      kind: 'match',
      id: AKASH,
    });
  });

  it('finds an entry by an "also called" spelling', () => {
    expect(resolveLookupNameAnswer(field(false), 'aakash   BLACK', candidates)).toEqual({
      kind: 'match',
      id: AKASH,
    });
  });

  it('prefers an active entry over a retired one with the same name', () => {
    const list: LookupNameCandidate[] = [
      { id: 'old', name: 'Akash', aliases: [], active: false },
      { id: 'new', name: 'AKASH', aliases: [], active: true },
    ];
    expect(resolveLookupNameAnswer(field(false), 'Akash', list)).toEqual({
      kind: 'match',
      id: 'new',
    });
  });

  it('adds a new name when quick-add is on', () => {
    expect(resolveLookupNameAnswer(field(true), ' Rain   Forest ', candidates)).toEqual({
      kind: 'new',
      value: 'Rain Forest',
    });
  });

  it('refuses a new name when quick-add is off', () => {
    expect(resolveLookupNameAnswer(field(false), 'Rain Forest', candidates)).toEqual({
      kind: 'refuse',
    });
  });
});
