import { opsFormsFeatureEnabled, opsFormsFlags, opsFormsGroupInheritEnabled, opsFormsLookupAnswerPullEnabled, opsFormsCreatableSelectEnabled } from './ops-forms-flags.js';

describe('opsFormsFlags', () => {
  const prev = { ...process.env };

  afterEach(() => {
    process.env.OPS_FORMS_LOOKUP = prev.OPS_FORMS_LOOKUP;
    process.env.OPS_FORMS_HEALTH = prev.OPS_FORMS_HEALTH;
    process.env.OPS_FORMS_WIDGETS = prev.OPS_FORMS_WIDGETS;
    process.env.OPS_FORMS_FLOW_TRIGGER = prev.OPS_FORMS_FLOW_TRIGGER;
    process.env.OPS_FORMS_LOOKUP_ANSWER_PULL = prev.OPS_FORMS_LOOKUP_ANSWER_PULL;
    process.env.OPS_FORMS_GROUP_INHERIT = prev.OPS_FORMS_GROUP_INHERIT;
    process.env.OPS_FORMS_CREATABLE_SELECT = prev.OPS_FORMS_CREATABLE_SELECT;
  });

  it('is on when env is unset (default on for production)', () => {
    delete process.env.OPS_FORMS_LOOKUP;
    expect(
      opsFormsFeatureEnabled('lookup', {
        enabledModules: { opsFormsLookup: true },
      }),
    ).toBe(true);
    expect(opsFormsFeatureEnabled('lookup', {})).toBe(true);
  });

  it('env false is a global kill-switch', () => {
    process.env.OPS_FORMS_LOOKUP = 'false';
    expect(
      opsFormsFeatureEnabled('lookup', {
        enabledModules: { opsFormsLookup: true },
      }),
    ).toBe(false);
  });

  it('org can turn a module off while env stays on', () => {
    process.env.OPS_FORMS_LOOKUP = 'true';
    process.env.OPS_FORMS_HEALTH = 'true';
    process.env.OPS_FORMS_WIDGETS = 'true';
    expect(opsFormsFeatureEnabled('lookup', {})).toBe(true);
    expect(
      opsFormsFeatureEnabled('lookup', {
        enabledModules: { opsFormsLookup: false },
      }),
    ).toBe(false);
    expect(
      opsFormsFlags({
        enabledModules: { opsFormsLookup: true, opsFormsHealth: false },
      }),
    ).toEqual({
      lookup: true,
      lookupAnswerPull: false,
      health: false,
      widgets: true,
      groupInherit: false,
      creatableSelect: true,
      costing: false,
    });
  });

  it('lookup answer pull is off unless the org opts in, and env can kill it', () => {
    delete process.env.OPS_FORMS_LOOKUP_ANSWER_PULL;
    expect(opsFormsLookupAnswerPullEnabled({})).toBe(false);
    expect(
      opsFormsLookupAnswerPullEnabled({
        enabledModules: { opsFormsLookupAnswerPull: false },
      }),
    ).toBe(false);
    expect(
      opsFormsLookupAnswerPullEnabled({
        enabledModules: { opsFormsLookupAnswerPull: true },
      }),
    ).toBe(true);

    process.env.OPS_FORMS_LOOKUP_ANSWER_PULL = 'false';
    expect(
      opsFormsLookupAnswerPullEnabled({
        enabledModules: { opsFormsLookupAnswerPull: true },
      }),
    ).toBe(false);
  });

  it('group inherit is off unless the org opts in; creatable select is on unless the org opts out', () => {
    delete process.env.OPS_FORMS_GROUP_INHERIT;
    delete process.env.OPS_FORMS_CREATABLE_SELECT;
    expect(opsFormsGroupInheritEnabled({})).toBe(false);
    expect(opsFormsCreatableSelectEnabled({})).toBe(true);
    expect(
      opsFormsGroupInheritEnabled({
        enabledModules: { opsFormsGroupInherit: true },
      }),
    ).toBe(true);
    expect(
      opsFormsCreatableSelectEnabled({
        enabledModules: { opsFormsCreatableSelect: false },
      }),
    ).toBe(false);
  });
});
