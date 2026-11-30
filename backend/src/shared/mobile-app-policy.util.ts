export type MobileAppPolicy = {
  allowedVersionCodes: number[];
  minBuildNumber: number;
  playStoreUrl: string;
};

export const DEFAULT_PLAY_STORE_URL =
  'https://play.google.com/store/apps/details?id=com.aicrm.aicrm_mobile';

export function defaultMinMobileBuild(): number {
  const raw = process.env.MIN_MOBILE_BUILD_NUMBER;
  const n = raw ? Number(raw) : 12;
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 12;
}

export function sanitizeVersionCodes(raw: unknown): number[] {
  if (!Array.isArray(raw)) return [];
  const codes = raw
    .map((v) => (typeof v === 'string' ? Number(v.trim()) : Number(v)))
    .filter((n) => Number.isFinite(n) && n > 0)
    .map((n) => Math.floor(n));
  return [...new Set(codes)].sort((a, b) => a - b);
}

export function parseMobileAppPolicy(settings: unknown): MobileAppPolicy {
  const root =
    settings && typeof settings === 'object'
      ? (settings as Record<string, unknown>)
      : {};
  const raw =
    root.mobileAppPolicy && typeof root.mobileAppPolicy === 'object'
      ? (root.mobileAppPolicy as Record<string, unknown>)
      : {};
  const min = Number(raw.minBuildNumber);
  const play =
    typeof raw.playStoreUrl === 'string' ? raw.playStoreUrl.trim() : '';
  return {
    allowedVersionCodes: sanitizeVersionCodes(raw.allowedVersionCodes),
    minBuildNumber:
      Number.isFinite(min) && min > 0 ? Math.floor(min) : defaultMinMobileBuild(),
    playStoreUrl: play || DEFAULT_PLAY_STORE_URL,
  };
}

export function isBuildAllowed(
  buildNumber: number | null | undefined,
  policy: MobileAppPolicy,
): boolean {
  if (buildNumber == null || !Number.isFinite(buildNumber) || buildNumber <= 0) {
    return false;
  }
  const build = Math.floor(buildNumber);
  if (policy.allowedVersionCodes.length > 0) {
    return policy.allowedVersionCodes.includes(build);
  }
  return build >= policy.minBuildNumber;
}

export function versionFailReason(
  buildNumber: number | null | undefined,
  policy: MobileAppPolicy,
): string {
  const installed =
    buildNumber != null && Number.isFinite(buildNumber)
      ? String(Math.floor(buildNumber))
      : 'unknown';
  if (policy.allowedVersionCodes.length > 0) {
    return `App version ${installed} is not in the working list (${policy.allowedVersionCodes.join(', ')}). Update from Play Store or contact the team.`;
  }
  return `App outdated (installed ${installed}, required ${policy.minBuildNumber}+). Update from Play Store or contact the team.`;
}


/** Preserve the union of legacy accepted builds while moving to one policy.
 * If any org used a minimum, one threshold must also cover explicit lower
 * builds. This can broaden acceptance; it must never force an existing update.
 * A superadmin save replaces the snapshot with an ordinary global policy.
 */
export function parsePlatformMobileAppPolicy(raw: unknown): MobileAppPolicy {
  const legacy = raw && typeof raw === 'object'
    ? (raw as Record<string, unknown>).legacyOrganizationPolicies : undefined;
  if (!Array.isArray(legacy) || legacy.length === 0) {
    return parseMobileAppPolicy({ mobileAppPolicy: raw });
  }
  const policies = legacy.map(parseMobileAppPolicy);
  const codes = sanitizeVersionCodes(policies.flatMap(p => p.allowedVersionCodes));
  const thresholds = policies.filter(p => p.allowedVersionCodes.length === 0).map(p => p.minBuildNumber);
  return {
    allowedVersionCodes: thresholds.length ? [] : codes,
    minBuildNumber: Math.min(...(thresholds.length ? [...thresholds, ...codes] : policies.map(p => p.minBuildNumber))),
    playStoreUrl: policies[0].playStoreUrl,
  };
}
