export type OpsFormsFeature = 'lookup' | 'health' | 'widgets';

const ENV_KEYS: Record<OpsFormsFeature, string> = {
  lookup: 'OPS_FORMS_LOOKUP',
  health: 'OPS_FORMS_HEALTH',
  widgets: 'OPS_FORMS_WIDGETS',
};

const ORG_KEYS: Record<OpsFormsFeature, string> = {
  lookup: 'opsFormsLookup',
  health: 'opsFormsHealth',
  widgets: 'opsFormsWidgets',
};

export const OPS_FORMS_FLOW_TRIGGER_ENV = 'OPS_FORMS_FLOW_TRIGGER';
export const OPS_FORMS_FLOW_TRIGGER_ORG = 'opsFormsFlowTrigger';

/** Lookup answer-pull. Default OFF — org must set enabledModules.opsFormsLookupAnswerPull = true. */
export const OPS_FORMS_LOOKUP_ANSWER_PULL_ENV = 'OPS_FORMS_LOOKUP_ANSWER_PULL';
export const OPS_FORMS_LOOKUP_ANSWER_PULL_ORG = 'opsFormsLookupAnswerPull';

/** Group-row default inherit. Default OFF. */
export const OPS_FORMS_GROUP_INHERIT_ENV = 'OPS_FORMS_GROUP_INHERIT';
export const OPS_FORMS_GROUP_INHERIT_ORG = 'opsFormsGroupInherit';

/**
 * Operations costing (cost heads, rate × quantity, cost lines). Default OFF:
 * env is a kill-switch (unset = allowed), org must set enabledModules.opsCosting = true.
 */
export const OPS_COSTING_ENV = 'OPS_COSTING';
export const OPS_COSTING_ORG = 'opsCosting';

/** Creatable select on standalone Forms. Default ON; org can set enabledModules.opsFormsCreatableSelect = false. */
export const OPS_FORMS_CREATABLE_SELECT_ENV = 'OPS_FORMS_CREATABLE_SELECT';
export const OPS_FORMS_CREATABLE_SELECT_ORG = 'opsFormsCreatableSelect';

/** Kill-switch: only an explicit `false` turns the feature off. Unset = on. */
export function envFlagTrue(name: string): boolean {
  const raw = String(process.env[name] ?? 'true').toLowerCase();
  return raw !== 'false' && raw !== '0' && raw !== 'off';
}

/** Opt-in: unset / anything other than true|1|on = off. */
export function envFlagOptIn(name: string): boolean {
  const raw = String(process.env[name] ?? '').toLowerCase();
  return raw === 'true' || raw === '1' || raw === 'on';
}

export function opsFormsFeatureEnabled(
  feature: OpsFormsFeature,
  orgSettings: Record<string, unknown> | null | undefined,
): boolean {
  if (!envFlagTrue(ENV_KEYS[feature])) return false;
  const modules = (orgSettings?.enabledModules ?? {}) as Record<
    string,
    unknown
  >;
  return modules[ORG_KEYS[feature]] !== false;
}

/** Form submit → ops flow. Same default-on kill-switch as other ops form extras. */
export function opsFormsFlowTriggerEnabled(
  orgSettings: Record<string, unknown> | null | undefined,
): boolean {
  if (!envFlagTrue(OPS_FORMS_FLOW_TRIGGER_ENV)) return false;
  const modules = (orgSettings?.enabledModules ?? {}) as Record<
    string,
    unknown
  >;
  return modules[OPS_FORMS_FLOW_TRIGGER_ORG] !== false;
}

/**
 * Copy a referenced submission's answer into a lookup field.
 * Env is a kill-switch (unset does not enable). Org key must be exactly true.
 */
export function opsFormsLookupAnswerPullEnabled(
  orgSettings: Record<string, unknown> | null | undefined,
): boolean {
  if (!envFlagTrue(OPS_FORMS_LOOKUP_ANSWER_PULL_ENV)) return false;
  const modules = (orgSettings?.enabledModules ?? {}) as Record<
    string,
    unknown
  >;
  return modules[OPS_FORMS_LOOKUP_ANSWER_PULL_ORG] === true;
}

export function opsFormsGroupInheritEnabled(
  orgSettings: Record<string, unknown> | null | undefined,
): boolean {
  if (!envFlagTrue(OPS_FORMS_GROUP_INHERIT_ENV)) return false;
  const modules = (orgSettings?.enabledModules ?? {}) as Record<
    string,
    unknown
  >;
  return modules[OPS_FORMS_GROUP_INHERIT_ORG] === true;
}

export function opsFormsCreatableSelectEnabled(
  orgSettings: Record<string, unknown> | null | undefined,
): boolean {
  if (!envFlagTrue(OPS_FORMS_CREATABLE_SELECT_ENV)) return false;
  const modules = (orgSettings?.enabledModules ?? {}) as Record<
    string,
    unknown
  >;
  return modules[OPS_FORMS_CREATABLE_SELECT_ORG] !== false;
}

export function opsCostingEnabled(
  orgSettings: Record<string, unknown> | null | undefined,
): boolean {
  if (!envFlagTrue(OPS_COSTING_ENV)) return false;
  const modules = (orgSettings?.enabledModules ?? {}) as Record<
    string,
    unknown
  >;
  return modules[OPS_COSTING_ORG] === true;
}

export function shouldTriggerOpsFlowFromForm(
  orgSettings: Record<string, unknown> | null | undefined,
  triggerFlowTemplateId?: string | null,
): boolean {
  if (!opsFormsFlowTriggerEnabled(orgSettings)) return false;
  return Boolean(triggerFlowTemplateId?.trim());
}

export function opsFormTriggerJobLabel(
  formName: string,
  now = new Date(),
): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}`;
  return `${formName} · ${stamp}`.slice(0, 255);
}

export function opsFormsFlags(
  orgSettings: Record<string, unknown> | null | undefined,
) {
  return {
    lookup: opsFormsFeatureEnabled('lookup', orgSettings),
    lookupAnswerPull: opsFormsLookupAnswerPullEnabled(orgSettings),
    health: opsFormsFeatureEnabled('health', orgSettings),
    widgets: opsFormsFeatureEnabled('widgets', orgSettings),
    groupInherit: opsFormsGroupInheritEnabled(orgSettings),
    creatableSelect: opsFormsCreatableSelectEnabled(orgSettings),
    costing: opsCostingEnabled(orgSettings),
  };
}
