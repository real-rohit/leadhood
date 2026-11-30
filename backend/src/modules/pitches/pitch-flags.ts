export const PITCH_MODULE_ENV = 'PITCH_MODULE';
export const PITCH_MODULE_ORG = 'pitches';

/** Kill-switch: only an explicit `false` turns the env flag off. Unset = on. */
function envFlagTrue(name: string): boolean {
  const raw = String(process.env[name] ?? 'true').toLowerCase();
  return raw !== 'false' && raw !== '0' && raw !== 'off';
}

/**
 * Digital pitches are opt-in per organization (meant for Leadhood's own sales workspace): the env
 * kill-switch must be on (unset counts as on) AND organizations.settings.enabledModules.pitches === true.
 */
export function pitchesEnabled(orgSettings: Record<string, unknown> | null | undefined): boolean {
  if (!envFlagTrue(PITCH_MODULE_ENV)) return false;
  const modules = (orgSettings?.enabledModules ?? {}) as Record<string, unknown>;
  return modules[PITCH_MODULE_ORG] === true;
}
