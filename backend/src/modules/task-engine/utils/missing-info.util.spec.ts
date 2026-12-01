import {
  effectiveRule,
  findMissingAnswers,
  missingCandidates,
  splitMissing,
  type FormPlace,
  type MissingInfoRuleRow,
} from './missing-info.util.js';

const q = (key: string, type = 'text') => ({ key, label: key, type }) as any;

describe('findMissingAnswers', () => {
  it('counts blanks of any question, required or not; false and 0 are answers', () => {
    const leaves = [
      q('a'),
      q('b'),
      q('c', 'boolean'),
      q('d', 'number'),
      q('e', 'multiselect'),
    ];
    const out = findMissingAnswers(leaves, { a: '  ', c: false, d: 0, e: [] });
    expect(out.map((m) => m.key)).toEqual(['a', 'b', 'e']);
  });

  it('ignores formula questions', () => {
    expect(findMissingAnswers([q('f', 'formula')], {})).toEqual([]);
  });

  it('counts only the named questions when the rule lists some', () => {
    const leaves = [q('block'), q('weight', 'number'), q('note')];
    expect(
      findMissingAnswers(leaves, { note: 'x' }, ['block']).map((m) => m.key),
    ).toEqual(['block']);
    expect(findMissingAnswers(leaves, { block: 'B1' }, ['block'])).toEqual([]);
    expect(findMissingAnswers(leaves, {}, []).map((m) => m.key)).toEqual([
      'block',
      'weight',
      'note',
    ]);
  });
});

describe('effectiveRule', () => {
  const rule = (
    scope: MissingInfoRuleRow['scope'],
    targetId: string | null,
    enabled: boolean,
  ): MissingInfoRuleRow => ({
    scope,
    targetId,
    enabled,
    mode: 'auto',
    assigneeUserIds: [],
    dueHours: 24,
    questionKeys: [],
  });
  const place: FormPlace = {
    formId: 'f1',
    formGroupIds: ['g1'],
    steps: [{ stepId: 's1', chainId: 'c1', chainGroupIds: ['g2'] }],
  };

  it('is off when nothing is set', () => {
    expect(effectiveRule(place, []).enabled).toBe(false);
  });

  it("carries the winning rule's question keys", () => {
    const r = { ...rule('form', 'f1', true), questionKeys: ['block'] };
    expect(
      effectiveRule(place, [rule('org', null, true), r]).questionKeys,
    ).toEqual(['block']);
    expect(
      effectiveRule(place, [rule('org', null, true)]).questionKeys,
    ).toEqual([]);
  });

  it('org on applies everywhere', () => {
    expect(effectiveRule(place, [rule('org', null, true)]).enabled).toBe(true);
  });

  it('the more specific level wins, including an explicit off', () => {
    const rules = [rule('org', null, true), rule('chain', 'c1', false)];
    expect(effectiveRule(place, rules).enabled).toBe(false);
    expect(
      effectiveRule(place, [...rules, rule('step', 's1', true)]).from?.scope,
    ).toBe('step');
    expect(
      effectiveRule(place, [...rules, rule('form', 'f1', true)]).from?.scope,
    ).toBe('form');
  });

  it('group rule covers a form via its own group or its chain group', () => {
    expect(effectiveRule(place, [rule('group', 'g2', true)]).enabled).toBe(
      true,
    );
    expect(effectiveRule(place, [rule('group', 'g1', true)]).enabled).toBe(
      true,
    );
    expect(effectiveRule(place, [rule('group', 'gX', true)]).enabled).toBe(
      false,
    );
  });
});

describe('missing-info routing', () => {
  const q = (key: string) => ({ key, label: key });

  it('block rules pick the person; the rule people narrow them', () => {
    expect(missingCandidates([], ['ajay'])).toEqual(['ajay']);
    expect(missingCandidates(['ajay', 'ganesh'], ['ganesh'])).toEqual([
      'ganesh',
    ]);
    // Block person outside the owner's list: the owner's list wins.
    expect(missingCandidates(['mohsin'], ['ajay'])).toEqual(['mohsin']);
    expect(missingCandidates(['mohsin'], null)).toEqual(['mohsin']);
    expect(missingCandidates([], null)).toEqual([]);
  });

  it('splits blanks by who may see each question', () => {
    const sees: Record<string, string[]> = {
      blade_21: ['ajay'],
      blade_10: ['ajay'],
      thin_wire: ['ganesh'],
    };
    const out = splitMissing(
      [q('blade_21'), q('blade_10'), q('thin_wire'), q('remark')],
      ['ajay', 'ganesh'],
      (u, k) => !sees[k] || sees[k].includes(u),
      0,
    );
    expect(out.get('ajay')?.map((x) => x.key)).toEqual([
      'blade_21',
      'blade_10',
      'remark',
    ]);
    expect(out.get('ganesh')?.map((x) => x.key)).toEqual(['thin_wire']);
  });

  it('no candidates = nothing (caller falls back)', () => {
    expect(splitMissing([q('a')], [], () => true).size).toBe(0);
  });
});
