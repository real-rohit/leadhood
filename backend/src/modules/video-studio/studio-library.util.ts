/**
 * Skill and reference video limits per plan. The org's saved values (settings.videoStudio.library,
 * Studio → Settings → Library) can only lower what the plan allows.
 */
import { planLimitsFromSettings } from '../billing/plan-limits.service.js';
import {
  STUDIO_DEFAULT_LIBRARY,
  type StudioLibrarySettings,
} from './studio.types.js';

export const STUDIO_LIBRARY_PLAN_CAPS: Record<string, StudioLibrarySettings> = {
  starter: {
    maxSkills: 10,
    maxSkillZipMb: 10,
    maxReferences: 5,
    maxReferenceMb: 60,
    maxReferenceSeconds: 90,
  },
  growth: {
    maxSkills: 30,
    maxSkillZipMb: 25,
    maxReferences: 20,
    maxReferenceMb: 140,
    maxReferenceSeconds: 180,
  },
  business: { ...STUDIO_DEFAULT_LIBRARY },
  custom: { ...STUDIO_DEFAULT_LIBRARY },
};

export interface StudioLibraryLimits extends StudioLibrarySettings {
  plan: string;
  /** What the plan allows (the UI shows it next to each control). */
  planCaps: StudioLibrarySettings;
}

/** The plan name used for the caps: trials count as growth, anything unknown as custom. */
export function libraryPlanOf(orgSettings: Record<string, unknown> | null | undefined): string {
  const plan = planLimitsFromSettings((orgSettings ?? {}) as Record<string, any>).plan;
  if (plan === 'trial') return 'growth';
  return STUDIO_LIBRARY_PLAN_CAPS[plan] ? plan : 'custom';
}

export function studioLibraryLimits(
  plan: string,
  saved: Partial<StudioLibrarySettings> | null | undefined,
): StudioLibraryLimits {
  const caps = STUDIO_LIBRARY_PLAN_CAPS[plan] ?? STUDIO_LIBRARY_PLAN_CAPS.custom;
  const pick = (k: keyof StudioLibrarySettings) => {
    const v = Number(saved?.[k]);
    return Number.isFinite(v) && v > 0 ? Math.min(Math.floor(v), caps[k]) : caps[k];
  };
  return {
    plan,
    planCaps: { ...caps },
    maxSkills: pick('maxSkills'),
    maxSkillZipMb: pick('maxSkillZipMb'),
    maxReferences: pick('maxReferences'),
    maxReferenceMb: pick('maxReferenceMb'),
    maxReferenceSeconds: pick('maxReferenceSeconds'),
  };
}
