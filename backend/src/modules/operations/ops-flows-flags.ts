export const OPS_FLOWS_CONTEXT_PREFILL_ENV = 'OPS_FLOWS_CONTEXT_PREFILL';
export const OPS_FLOWS_CONTEXT_PREFILL_ORG = 'opsFlowsContextPrefill';

export const OPS_FLOWS_LOOPBACK_ROUTING_ENV = 'OPS_FLOWS_LOOPBACK_ROUTING';
export const OPS_FLOWS_LOOPBACK_ROUTING_ORG = 'opsFlowsLoopbackRouting';

export const OPS_FLOWS_RECURSIVE_FANOUT_ENV = 'OPS_FLOWS_RECURSIVE_FANOUT';
export const OPS_FLOWS_RECURSIVE_FANOUT_ORG = 'opsFlowsRecursiveFanout';

export const OPS_FLOWS_REMAINING_QUANTITY_ENV = 'OPS_FLOWS_REMAINING_QUANTITY';
export const OPS_FLOWS_REMAINING_QUANTITY_ORG = 'opsFlowsRemainingQuantity';

export const OPS_FLOWS_SELECT_OTHER_ENV = 'OPS_FLOWS_SELECT_OTHER';
export const OPS_FLOWS_SELECT_OTHER_ORG = 'opsFlowsSelectOther';

export const OPS_FLOWS_FORMULA_FIELDS_ENV = 'OPS_FLOWS_FORMULA_FIELDS';
export const OPS_FLOWS_FORMULA_FIELDS_ORG = 'opsFlowsFormulaFields';

export const OPS_FLOWS_TRISTATE_BOOLEAN_ENV = 'OPS_FLOWS_TRISTATE_BOOLEAN';
export const OPS_FLOWS_TRISTATE_BOOLEAN_ORG = 'opsFlowsTristateBoolean';

export const OPS_FLOWS_CROSS_STAGE_SHOWIF_ENV = 'OPS_FLOWS_CROSS_STAGE_SHOWIF';
export const OPS_FLOWS_CROSS_STAGE_SHOWIF_ORG = 'opsFlowsCrossStageShowif';

export const OPS_FLOWS_DATETIME_FIELDS_ENV = 'OPS_FLOWS_DATETIME_FIELDS';
export const OPS_FLOWS_DATETIME_FIELDS_ORG = 'opsFlowsDatetimeFields';

export const DEFAULT_MAX_STAGE_VISITS = 20;

/** Kill-switch: only an explicit `false` turns the env flag off. Unset = on. */
function envFlagTrue(name: string): boolean {
  const raw = String(process.env[name] ?? 'true').toLowerCase();
  return raw !== 'false' && raw !== '0' && raw !== 'off';
}

/**
 * Opt-in module: env kill-switch must be on (unset counts as on) AND
 * enabledModules[orgKey] === true. Unset org key is off.
 */
function orgOptIn(
  envName: string,
  orgKey: string,
  orgSettings: Record<string, unknown> | null | undefined,
): boolean {
  if (!envFlagTrue(envName)) return false;
  const modules = (orgSettings?.enabledModules ?? {}) as Record<string, unknown>;
  return modules[orgKey] === true;
}

/**
 * Context prefill is OFF by default (org must opt in).
 * Env uses the same kill-switch as OPS_FORMS_FLOW_TRIGGER: explicit false/0/off disables globally.
 * Unset env does not turn the feature on by itself — enabledModules.opsFlowsContextPrefill must be true.
 */
export function opsFlowsContextPrefillEnabled(
  orgSettings: Record<string, unknown> | null | undefined,
): boolean {
  return orgOptIn(OPS_FLOWS_CONTEXT_PREFILL_ENV, OPS_FLOWS_CONTEXT_PREFILL_ORG, orgSettings);
}

export function opsFlowsLoopbackRoutingEnabled(
  orgSettings: Record<string, unknown> | null | undefined,
): boolean {
  return orgOptIn(OPS_FLOWS_LOOPBACK_ROUTING_ENV, OPS_FLOWS_LOOPBACK_ROUTING_ORG, orgSettings);
}

export function opsFlowsRecursiveFanoutEnabled(
  orgSettings: Record<string, unknown> | null | undefined,
): boolean {
  return orgOptIn(OPS_FLOWS_RECURSIVE_FANOUT_ENV, OPS_FLOWS_RECURSIVE_FANOUT_ORG, orgSettings);
}

export function opsFlowsRemainingQuantityEnabled(
  orgSettings: Record<string, unknown> | null | undefined,
): boolean {
  return orgOptIn(
    OPS_FLOWS_REMAINING_QUANTITY_ENV,
    OPS_FLOWS_REMAINING_QUANTITY_ORG,
    orgSettings,
  );
}

export function opsFlowsSelectOtherEnabled(
  orgSettings: Record<string, unknown> | null | undefined,
): boolean {
  return orgOptIn(OPS_FLOWS_SELECT_OTHER_ENV, OPS_FLOWS_SELECT_OTHER_ORG, orgSettings);
}

export function opsFlowsFormulaFieldsEnabled(
  orgSettings: Record<string, unknown> | null | undefined,
): boolean {
  return orgOptIn(OPS_FLOWS_FORMULA_FIELDS_ENV, OPS_FLOWS_FORMULA_FIELDS_ORG, orgSettings);
}

export function opsFlowsTristateBooleanEnabled(
  orgSettings: Record<string, unknown> | null | undefined,
): boolean {
  return orgOptIn(OPS_FLOWS_TRISTATE_BOOLEAN_ENV, OPS_FLOWS_TRISTATE_BOOLEAN_ORG, orgSettings);
}

export function opsFlowsCrossStageShowifEnabled(
  orgSettings: Record<string, unknown> | null | undefined,
): boolean {
  return orgOptIn(
    OPS_FLOWS_CROSS_STAGE_SHOWIF_ENV,
    OPS_FLOWS_CROSS_STAGE_SHOWIF_ORG,
    orgSettings,
  );
}

export function opsFlowsDatetimeFieldsEnabled(
  orgSettings: Record<string, unknown> | null | undefined,
): boolean {
  return orgOptIn(OPS_FLOWS_DATETIME_FIELDS_ENV, OPS_FLOWS_DATETIME_FIELDS_ORG, orgSettings);
}

export function opsFlowsFlags(orgSettings: Record<string, unknown> | null | undefined) {
  return {
    contextPrefill: opsFlowsContextPrefillEnabled(orgSettings),
    loopbackRouting: opsFlowsLoopbackRoutingEnabled(orgSettings),
    recursiveFanout: opsFlowsRecursiveFanoutEnabled(orgSettings),
    remainingQuantity: opsFlowsRemainingQuantityEnabled(orgSettings),
    selectOther: opsFlowsSelectOtherEnabled(orgSettings),
    formulaFields: opsFlowsFormulaFieldsEnabled(orgSettings),
    tristateBoolean: opsFlowsTristateBooleanEnabled(orgSettings),
    crossStageShowif: opsFlowsCrossStageShowifEnabled(orgSettings),
    datetimeFields: opsFlowsDatetimeFieldsEnabled(orgSettings),
  };
}
