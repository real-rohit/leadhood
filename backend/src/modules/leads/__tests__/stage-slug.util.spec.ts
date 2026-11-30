import {
  slugifyStageName,
  inferStageKindFromName,
  DEFAULT_PIPELINE_STAGES,
} from '../utils/stage-slug.util.js';
import {
  buildDefaultProgressionRules,
  GENERIC_PROGRESSION_RULES,
  MARBLE_CRM_PROGRESSION_RULES,
  STONE_B2B_PROGRESSION_RULES,
} from '../utils/stage-progression-seed.util.js';

describe('stage-slug.util', () => {
  it('slugifies display names', () => {
    expect(slugifyStageName('Ready To Buy On Call')).toBe(
      'ready_to_buy_on_call',
    );
    expect(slugifyStageName('Future / Nurture Later')).toBe(
      'future_nurture_later',
    );
    expect(slugifyStageName('Photos & Price Shared')).toBe(
      'photos_price_shared',
    );
    expect(slugifyStageName('Won – Client')).toBe('won_client');
  });

  it('infers kind from name', () => {
    expect(inferStageKindFromName('Won')).toBe('won');
    expect(inferStageKindFromName('Won – Client')).toBe('won');
    expect(inferStageKindFromName('Lost')).toBe('lost');
    expect(inferStageKindFromName('Future / Nurture Later')).toBe('future');
    expect(inferStageKindFromName('Qualified Lead')).toBe('open');
  });

  it('default seed stages include slug and kinds', () => {
    const won = DEFAULT_PIPELINE_STAGES.find((s) => s.slug === 'won');
    const lost = DEFAULT_PIPELINE_STAGES.find((s) => s.slug === 'lost');
    const future = DEFAULT_PIPELINE_STAGES.find((s) => s.slug === 'future');
    expect(won?.kind).toBe('won');
    expect(lost?.kind).toBe('lost');
    expect(future?.kind).toBe('future');
  });
});

describe('stage-progression-seed.util', () => {
  it('filters rules to existing stage slugs', () => {
    const rules = buildDefaultProgressionRules(
      new Set(['contacted', 'qualified', 'proposal']),
    );
    expect(rules.every((r) => ['contacted', 'qualified', 'proposal'].includes(r.toStageSlug))).toBe(
      true,
    );
    expect(rules.some((r) => r.toStageSlug === 'won')).toBe(false);
  });

  it('includes stone rules when custom slugs exist', () => {
    const rules = buildDefaultProgressionRules(
      new Set([
        ...GENERIC_PROGRESSION_RULES.map((r) => r.toStageSlug),
        'ready_to_buy_on_call',
        'ready_to_visit_factory',
      ]),
    );
    expect(
      rules.some((r) => r.toStageSlug === 'ready_to_visit_factory'),
    ).toBe(true);
    expect(STONE_B2B_PROGRESSION_RULES.length).toBeGreaterThan(0);
  });

  it('includes stone rules when template forced', () => {
    const rules = buildDefaultProgressionRules(new Set(['ready_to_buy_on_call']), {
      includeStoneTemplate: true,
    });
    expect(rules.some((r) => r.toStageSlug === 'ready_to_buy_on_call')).toBe(
      true,
    );
  });

  it('prefers marble rules when marble mid-funnel stages exist', () => {
    const rules = buildDefaultProgressionRules(
      new Set([
        'new',
        'contacted',
        'qualified',
        'photos_price_shared',
        'interested_follow_up',
        'ready_to_visit_factory',
        'ready_to_buy_on_call',
        'proposal',
        'won',
        'lost',
        'future',
      ]),
    );
    expect(rules.some((r) => r.toStageSlug === 'photos_price_shared')).toBe(
      true,
    );
    expect(
      rules.some(
        (r) =>
          r.toStageSlug === 'ready_to_buy_on_call' &&
          r.trigger === 'keyword_any',
      ),
    ).toBe(false);
    expect(
      rules.some(
        (r) =>
          r.toStageSlug === 'won' && r.trigger === 'artifact_accepted',
      ),
    ).toBe(false);
    expect(MARBLE_CRM_PROGRESSION_RULES.length).toBeGreaterThan(0);
  });
});
