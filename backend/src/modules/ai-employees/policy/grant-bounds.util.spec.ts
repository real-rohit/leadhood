import {
  alwaysAllowCovers,
  amountInrOf,
  hasFreeText,
  withinArgBounds,
} from './grant-bounds.util.js';

describe('"Always allow like this" bounds', () => {
  it('T3 covers only the approved template to the approved lead, never free text', () => {
    const limits = { templateIds: ['tpl-visit'], leadIds: ['lead-a'] };
    expect(
      alwaysAllowCovers(limits, 3, {
        leadId: 'lead-a',
        templateId: 'tpl-visit',
      }),
    ).toBe(true);
    expect(
      alwaysAllowCovers(limits, 3, {
        leadId: 'lead-a',
        templateId: 'tpl-price-list',
      }),
    ).toBe(false);
    expect(
      alwaysAllowCovers(limits, 3, {
        leadId: 'lead-b',
        templateId: 'tpl-visit',
      }),
    ).toBe(false);
    expect(
      alwaysAllowCovers(limits, 3, {
        leadId: 'lead-a',
        templateId: 'tpl-visit',
        content: 'Hi',
      }),
    ).toBe(false);
    expect(
      alwaysAllowCovers(limits, 3, {
        conversationId: 'c',
        templateId: 'tpl-visit',
      }),
    ).toBe(false);
    expect(
      alwaysAllowCovers({ templateIds: ['tpl-visit'] }, 3, {
        leadId: 'x',
        templateId: 'tpl-visit',
      }),
    ).toBe(false);
  });

  it('T1-T2 keep every id-like argument to the approved value; free text may differ', () => {
    const limits = {
      argBounds: { leadId: 'A', userId: 'owner', content: 'old' },
    };
    expect(alwaysAllowCovers(limits, 2, { leadId: 'A', userId: 'owner' })).toBe(
      true,
    );
    expect(alwaysAllowCovers(limits, 2, { leadId: 'B', userId: 'agent' })).toBe(
      false,
    );
    expect(alwaysAllowCovers(limits, 2, { leadId: 'A', userId: 'agent' })).toBe(
      false,
    );
    expect(
      alwaysAllowCovers(limits, 1, { leadId: 'A', content: 'new words' }),
    ).toBe(true);
    expect(alwaysAllowCovers(limits, 2, { leadId: 'A', stageId: 's1' })).toBe(
      false,
    );
    expect(withinArgBounds({ leadIds: ['a', 'b'] }, { leadIds: ['a'] })).toBe(
      true,
    );
    expect(withinArgBounds({ leadIds: ['a'] }, { leadIds: ['a', 'c'] })).toBe(
      false,
    );
  });

  it('T5 covers an amount at or under the ceiling only', () => {
    expect(
      alwaysAllowCovers({ amountCeilingInr: 5000 }, 5, { total: 4999 }),
    ).toBe(true);
    expect(
      alwaysAllowCovers({ amountCeilingInr: 5000 }, 5, { total: 5001 }),
    ).toBe(false);
    expect(alwaysAllowCovers({ amountCeilingInr: 5000 }, 5, {})).toBe(false);
    expect(amountInrOf({ amountInr: '1200' })).toBe(1200);
  });

  it('never covers T4, T6, T7 or T8', () => {
    for (const tier of [4, 6, 7, 8] as const)
      expect(
        alwaysAllowCovers(
          { argBounds: {}, templateIds: ['t'], leadIds: ['l'] },
          tier,
          {},
        ),
      ).toBe(false);
  });

  it('spots free text', () => {
    expect(hasFreeText({ content: '  ' })).toBe(false);
    expect(hasFreeText({ message: 'Rate kal' })).toBe(true);
  });
});
