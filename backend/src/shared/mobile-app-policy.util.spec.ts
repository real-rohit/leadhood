import { isBuildAllowed, parseMobileAppPolicy, parsePlatformMobileAppPolicy } from './mobile-app-policy.util.js';

describe('platform version policy rollout compatibility', () => {
  const env = process.env.MIN_MOBILE_BUILD_NUMBER;
  afterEach(() => {
    if (env === undefined) delete process.env.MIN_MOBILE_BUILD_NUMBER;
    else process.env.MIN_MOBILE_BUILD_NUMBER = env;
  });
  it('combines exact working lists without accepting other builds', () => {
    const policy = parsePlatformMobileAppPolicy({ legacyOrganizationPolicies: [
      { mobileAppPolicy: { allowedVersionCodes: [22, 23] } },
      { mobileAppPolicy: { allowedVersionCodes: [24] } },
    ] });
    expect(policy.allowedVersionCodes).toEqual([22, 23, 24]);
    expect(isBuildAllowed(21, policy)).toBe(false);
    expect(isBuildAllowed(25, policy)).toBe(false);
  });
  it.each([
    [{ mobileAppPolicy: { minBuildNumber: 20 } }, { mobileAppPolicy: { allowedVersionCodes: [18, 24] } }],
    [null, { mobileAppPolicy: { allowedVersionCodes: [24] } }],
    [{ mobileAppPolicy: { allowedVersionCodes: [] } }, { mobileAppPolicy: { minBuildNumber: 22 } }],
    [{ mobileAppPolicy: { allowedVersionCodes: ['23', 'bad', -1] } }, {}],
  ])('never excludes a build accepted by any previous org policy (%j)', (a, b) => {
    process.env.MIN_MOBILE_BUILD_NUMBER = '9';
    const previous = [a, b].map(parseMobileAppPolicy);
    const next = parsePlatformMobileAppPolicy({ legacyOrganizationPolicies: [a, b] });
    for (let build = 1; build < 100; build++) {
      if (previous.some(p => isBuildAllowed(build, p))) expect(isBuildAllowed(build, next)).toBe(true);
    }
  });
  it('respects a superadmin exact list, including removal of old builds', () => {
    const saved = parsePlatformMobileAppPolicy({ allowedVersionCodes: [24], minBuildNumber: 12 });
    expect(isBuildAllowed(23, saved)).toBe(false);
    expect(isBuildAllowed(24, saved)).toBe(true);
  });
});
