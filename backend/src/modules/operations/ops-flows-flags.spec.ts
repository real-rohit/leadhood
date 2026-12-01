import { opsFlowsContextPrefillEnabled, opsFlowsFlags } from './ops-flows-flags.js';

describe('opsFlowsContextPrefillEnabled', () => {
  const prev = process.env.OPS_FLOWS_CONTEXT_PREFILL;

  afterEach(() => {
    if (prev === undefined) delete process.env.OPS_FLOWS_CONTEXT_PREFILL;
    else process.env.OPS_FLOWS_CONTEXT_PREFILL = prev;
  });

  it('is off when env and org module are unset', () => {
    delete process.env.OPS_FLOWS_CONTEXT_PREFILL;
    expect(opsFlowsContextPrefillEnabled({})).toBe(false);
    expect(opsFlowsContextPrefillEnabled(null)).toBe(false);
  });

  it('is off when org has not opted in even if env is true', () => {
    process.env.OPS_FLOWS_CONTEXT_PREFILL = 'true';
    expect(opsFlowsContextPrefillEnabled({})).toBe(false);
    expect(
      opsFlowsContextPrefillEnabled({
        enabledModules: { opsFlowsContextPrefill: false },
      }),
    ).toBe(false);
  });

  it('is on when env is unset/true and org module is true', () => {
    delete process.env.OPS_FLOWS_CONTEXT_PREFILL;
    expect(
      opsFlowsContextPrefillEnabled({
        enabledModules: { opsFlowsContextPrefill: true },
      }),
    ).toBe(true);
    process.env.OPS_FLOWS_CONTEXT_PREFILL = 'true';
    expect(
      opsFlowsContextPrefillEnabled({
        enabledModules: { opsFlowsContextPrefill: true },
      }),
    ).toBe(true);
  });

  it('env false is a global kill-switch', () => {
    process.env.OPS_FLOWS_CONTEXT_PREFILL = 'false';
    expect(
      opsFlowsContextPrefillEnabled({
        enabledModules: { opsFlowsContextPrefill: true },
      }),
    ).toBe(false);
  });
});

describe('opsFlowsFlags extras default off', () => {
  const keys = [
    ['OPS_FLOWS_LOOPBACK_ROUTING', 'opsFlowsLoopbackRouting', 'loopbackRouting'],
    ['OPS_FLOWS_RECURSIVE_FANOUT', 'opsFlowsRecursiveFanout', 'recursiveFanout'],
    ['OPS_FLOWS_REMAINING_QUANTITY', 'opsFlowsRemainingQuantity', 'remainingQuantity'],
    ['OPS_FLOWS_SELECT_OTHER', 'opsFlowsSelectOther', 'selectOther'],
    ['OPS_FLOWS_FORMULA_FIELDS', 'opsFlowsFormulaFields', 'formulaFields'],
    ['OPS_FLOWS_TRISTATE_BOOLEAN', 'opsFlowsTristateBoolean', 'tristateBoolean'],
    ['OPS_FLOWS_CROSS_STAGE_SHOWIF', 'opsFlowsCrossStageShowif', 'crossStageShowif'],
    ['OPS_FLOWS_DATETIME_FIELDS', 'opsFlowsDatetimeFields', 'datetimeFields'],
  ] as const;

  afterEach(() => {
    for (const [env] of keys) delete process.env[env];
  });

  it('is off when the org has not opted in', () => {
    const flags = opsFlowsFlags({});
    for (const [, , key] of keys) {
      expect(flags[key]).toBe(false);
    }
  });

  it('turns one feature on only when that org module is true', () => {
    for (const [env, orgKey, key] of keys) {
      delete process.env[env];
      const flags = opsFlowsFlags({ enabledModules: { [orgKey]: true } });
      expect(flags[key]).toBe(true);
      for (const [, , other] of keys) {
        if (other !== key) expect(flags[other]).toBe(false);
      }
    }
  });

  it('env false is a kill-switch even when the org opted in', () => {
    const [env, orgKey, key] = keys[0];
    process.env[env] = 'false';
    const flags = opsFlowsFlags({ enabledModules: { [orgKey]: true } });
    expect(flags[key]).toBe(false);
  });
});
