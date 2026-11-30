import { STUDIO_LIBRARY_PLAN_CAPS, studioLibraryLimits } from './studio-library.util.js';

describe('studioLibraryLimits', () => {
  it('uses the plan caps when nothing is saved', () => {
    const l = studioLibraryLimits('starter', null);
    expect(l).toMatchObject({ plan: 'starter', ...STUDIO_LIBRARY_PLAN_CAPS.starter });
    expect(l.planCaps).toEqual(STUDIO_LIBRARY_PLAN_CAPS.starter);
  });

  it('lets the org lower a limit but never raise it over the plan', () => {
    const l = studioLibraryLimits('growth', { maxSkills: 5, maxReferences: 999, maxReferenceMb: 0 });
    expect(l.maxSkills).toBe(5);
    expect(l.maxReferences).toBe(STUDIO_LIBRARY_PLAN_CAPS.growth.maxReferences);
    expect(l.maxReferenceMb).toBe(STUDIO_LIBRARY_PLAN_CAPS.growth.maxReferenceMb);
  });

  it('treats an unknown plan as custom', () => {
    expect(studioLibraryLimits('enterprise-x', null).planCaps).toEqual(STUDIO_LIBRARY_PLAN_CAPS.custom);
  });
});
