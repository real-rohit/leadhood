export const VASTU_MODULE_ENV = 'VASTU_MODULE';
export const VASTU_MODULE_ORG = 'vastu';

/** Kill-switch: only an explicit `false` turns the env flag off. Unset = on. */
function envFlagTrue(name: string): boolean {
  const raw = String(process.env[name] ?? 'true').toLowerCase();
  return raw !== 'false' && raw !== '0' && raw !== 'off';
}

/**
 * Vastu Map is opt-in per organization: the env kill-switch must be on (unset counts as on)
 * AND organizations.settings.enabledModules.vastu === true.
 */
export function vastuEnabled(orgSettings: Record<string, unknown> | null | undefined): boolean {
  if (!envFlagTrue(VASTU_MODULE_ENV)) return false;
  const modules = (orgSettings?.enabledModules ?? {}) as Record<string, unknown>;
  return modules[VASTU_MODULE_ORG] === true;
}

/** Google Maps keys: the separate browser / server keys when set, else the one GOOGLE_MAPS_API_KEY for both. */
export function mapsKeys(env: Record<string, string | undefined> = process.env): { browser: string | null; server: string | null } {
  const one = env.GOOGLE_MAPS_API_KEY || null;
  return { browser: env.GOOGLE_MAPS_BROWSER_KEY || one, server: env.GOOGLE_MAPS_SERVER_KEY || one };
}

/** The Vastu-only plan reading model (organizations.settings.vastu.aiModel), or null for the org default. */
export function vastuAiModel(orgSettings: Record<string, unknown> | null | undefined): string | null {
  const v = (orgSettings?.vastu ?? {}) as Record<string, unknown>;
  return typeof v.aiModel === 'string' && v.aiModel.trim() ? v.aiModel.trim() : null;
}
