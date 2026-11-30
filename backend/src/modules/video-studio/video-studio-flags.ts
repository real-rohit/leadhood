import { ForbiddenException } from '@nestjs/common';

export const VIDEO_STUDIO_MODULE_ENV = 'VIDEO_STUDIO';
export const VIDEO_STUDIO_MODULE_ORG = 'videoStudio';
export const VIDEO_STUDIO_NOT_ENABLED =
  'The AI + Human Video Studio is not enabled for this organization. A Leadhood Super Admin can turn it on.';

/** Kill-switch: only an explicit `false` turns the env flag off. Unset = on. */
function envFlagTrue(name: string): boolean {
  const raw = String(process.env[name] ?? 'true').toLowerCase();
  return raw !== 'false' && raw !== '0' && raw !== 'off';
}

/**
 * The studio is ON by default for every org. A Super Admin can turn it off for one org
 * (organizations.settings.enabledModules.videoStudio === false, via the Super Admin
 * modules screen or the update_org_modules MCP tool). The env VIDEO_STUDIO=false
 * switches it off everywhere.
 */
export function videoStudioEnabled(
  orgSettings: Record<string, unknown> | null | undefined,
): boolean {
  if (!envFlagTrue(VIDEO_STUDIO_MODULE_ENV)) return false;
  const modules = (orgSettings?.enabledModules ?? {}) as Record<
    string,
    unknown
  >;
  return modules[VIDEO_STUDIO_MODULE_ORG] !== false;
}

/** Org flag of the Video Studio v2 screens (PRD v2.1): settings.enabledModules.studioV2. */
export const STUDIO_V2_MODULE_ORG = 'studioV2';

/**
 * Video Studio v2 (tiers, credits meter, …) is on for every org since 2026-11-19 (owner's go-ahead);
 * a Super Admin can still turn it off for one org with enabledModules.studioV2 = false.
 * Accepts the org row or its settings.
 */
export function isStudioV2(
  org: { settings?: unknown } | Record<string, unknown> | null | undefined,
): boolean {
  const o = (org ?? {}) as Record<string, unknown>;
  const settings = (o.settings && typeof o.settings === 'object' ? o.settings : o) as Record<string, unknown>;
  const modules = (settings.enabledModules ?? {}) as Record<string, unknown>;
  return modules[STUDIO_V2_MODULE_ORG] !== false;
}

export function assertVideoStudioEnabled(
  orgSettings: Record<string, unknown> | null | undefined,
): void {
  if (!videoStudioEnabled(orgSettings))
    throw new ForbiddenException(VIDEO_STUDIO_NOT_ENABLED);
}
