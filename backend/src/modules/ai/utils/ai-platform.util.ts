/**
 * Platform AI settings (System Console → AI platform): the AI keys and models every organization
 * runs on, plus BYOK (bring your own key). Stored in platform_settings under AI_PLATFORM_SETTING_KEY.
 *
 * The org's own organizations.settings.aiSettings keeps its behaviour settings (follow-up policy,
 * pauses, sales guards, budgets…). Only the key + model fields below come from the platform, unless
 * BYOK is on for the org and it has saved its own key. Pure helpers, no I/O.
 */

export const AI_PLATFORM_SETTING_KEY = 'aiPlatform';

/** aiSettings fields that hold keys or pick models: the platform part of the settings. */
export const PLATFORM_AI_FIELDS = [
  'provider',
  'apiKey',
  'baseUrl',
  'model',
  'lowEffortModel',
  'fallbackEnabled',
  'fallbackProvider',
  'fallbackApiKey',
  'fallbackBaseUrl',
  'fallbackModel',
  'providerKeys',
  'serviceModels',
  'embeddingModel',
  'imageModel',
  'photoReadModel',
  'assistantModel',
  'transcriptionModel',
  'videoModel',
  'mediaKeys',
  'mediaModels',
] as const;

export type ByokMode = 'off' | 'optional' | 'required';
export const BYOK_MODES: ByokMode[] = ['off', 'optional', 'required'];

/** Voice / video vendors used by the Video Studio (keys in `mediaKeys`, write-only like providerKeys). */
export const MEDIA_VENDORS = ['elevenlabs', 'kling', 'runway', 'luma', 'fal', 'replicate', 'higgsfield', 'heygen'] as const;
export type MediaVendor = (typeof MEDIA_VENDORS)[number];

export interface AiPlatformSettings {
  /** Off = every org runs on its own aiSettings keys (the behaviour before platform keys). */
  enabled: boolean;
  /**
   * FR-24: avatar presenter clips on Leadhood's own HeyGen business account (mediaKeys.heygen)
   * for orgs that have not connected HeyGen themselves, charged in credits. Off by default; an
   * org's own HeyGen connection always wins.
   */
  heygenPlatform?: boolean;
  byokMode: ByokMode;
  /** Per-org override of byokMode (absent = follow the platform mode). */
  byokOrgs: Record<string, ByokMode>;
  /** The key + model fields (same shape as aiSettings). */
  ai: Record<string, any>;
}

export const DEFAULT_AI_PLATFORM: AiPlatformSettings = { enabled: false, byokMode: 'off', byokOrgs: {}, ai: {} };

/**
 * Vendors that only ever run on Leadhood's platform account (Super Admin → AI platform): never an
 * org's own key, whatever the "Use platform keys" switch or BYOK says. Always charged in credits.
 */
export const PLATFORM_ONLY_MEDIA_VENDORS = ['higgsfield', 'heygen'] as const;
export type PlatformOnlyMediaVendor = (typeof PLATFORM_ONLY_MEDIA_VENDORS)[number];
export const isPlatformOnlyMediaVendor = (v: unknown): v is PlatformOnlyMediaVendor =>
  typeof v === 'string' && (PLATFORM_ONLY_MEDIA_VENDORS as readonly string[]).includes(v);

/** The platform key of a platform-only vendor ('' when none is saved). */
export function platformOnlyMediaKey(
  platform: Pick<AiPlatformSettings, 'ai'> | null | undefined,
  vendor: PlatformOnlyMediaVendor,
): string {
  const key = platform?.ai?.mediaKeys?.[vendor];
  return typeof key === 'string' ? key.trim() : '';
}

/** The platform-only vendors named in a mediaKeys input (an org may not save these). */
export function platformOnlyKeysIn(mediaKeys: unknown): PlatformOnlyMediaVendor[] {
  let o: unknown = mediaKeys;
  if (typeof o === 'string') {
    try {
      o = JSON.parse(o);
    } catch {
      return [];
    }
  }
  if (!o || typeof o !== 'object' || Array.isArray(o)) return [];
  return Object.keys(o).filter(isPlatformOnlyMediaVendor);
}

const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
export const isByokMode = (v: unknown): v is ByokMode => BYOK_MODES.includes(v as ByokMode);

/** Saved setting → full settings (bad parts fall back to the defaults). */
export function parseAiPlatformSettings(raw: unknown): AiPlatformSettings {
  const input = raw && typeof raw === 'object' ? (raw as Record<string, any>) : {};
  const byokOrgs: Record<string, ByokMode> = {};
  if (input.byokOrgs && typeof input.byokOrgs === 'object') {
    for (const [orgId, mode] of Object.entries(input.byokOrgs)) {
      if (isUuid(orgId) && isByokMode(mode)) byokOrgs[orgId] = mode;
    }
  }
  return {
    enabled: input.enabled === true,
    heygenPlatform: input.heygenPlatform === true,
    byokMode: isByokMode(input.byokMode) ? input.byokMode : 'off',
    byokOrgs,
    ai: pickPlatformFields(input.ai),
  };
}

export function pickPlatformFields(ai: unknown): Record<string, any> {
  const src = ai && typeof ai === 'object' ? (ai as Record<string, any>) : {};
  const out: Record<string, any> = {};
  for (const f of PLATFORM_AI_FIELDS) if (src[f] !== undefined) out[f] = src[f];
  return out;
}

export function omitPlatformFields(ai: unknown): Record<string, any> {
  const out: Record<string, any> = { ...((ai && typeof ai === 'object' ? ai : {}) as Record<string, any>) };
  for (const f of PLATFORM_AI_FIELDS) delete out[f];
  return out;
}

const hasText = (v: unknown) => typeof v === 'string' && v.trim().length > 0;

/** The org saved at least one AI key of its own (per-provider key or an old single key). */
export function orgHasOwnAiKey(orgAi: Record<string, any> | null | undefined): boolean {
  if (!orgAi) return false;
  if (hasText(orgAi.apiKey) || hasText(orgAi.fallbackApiKey)) return true;
  const keys = orgAi.providerKeys;
  return !!keys && typeof keys === 'object' && Object.values(keys).some(hasText);
}

export function byokModeForOrg(p: AiPlatformSettings, organizationId: string): ByokMode {
  return p.byokOrgs[organizationId] ?? p.byokMode;
}

/** Where an org's AI calls get their keys, and who pays for them. */
export type AiKeySource =
  /** Platform keys off: the org's own aiSettings, as before. */
  | 'org'
  /** Platform keys (Leadhood pays; credits charged). */
  | 'platform'
  /** BYOK on and the org has its own key: its keys, no credits. */
  | 'byok';

export interface EffectiveAiSettings {
  settings: Record<string, any>;
  source: AiKeySource;
  byokMode: ByokMode;
  /** BYOK is required for this org but it has no key yet: AI stays off until it adds one. */
  byokKeyMissing: boolean;
}

/**
 * The settings an org's AI calls run on: its behaviour fields + the key/model fields from the
 * platform, or from the org itself when BYOK is on and it has a key.
 */
export function effectiveAiSettings(
  orgAi: Record<string, any> | null | undefined,
  platform: AiPlatformSettings,
  organizationId: string,
): EffectiveAiSettings {
  const own = (orgAi || {}) as Record<string, any>;
  const byokMode = byokModeForOrg(platform, organizationId);
  if (!platform.enabled) return { settings: own, source: 'org', byokMode, byokKeyMissing: false };
  const behaviour = omitPlatformFields(own);
  if (byokMode !== 'off' && orgHasOwnAiKey(own)) {
    return { settings: { ...behaviour, ...pickPlatformFields(own) }, source: 'byok', byokMode, byokKeyMissing: false };
  }
  if (byokMode === 'required') {
    // No key: the org's model choices (if any) with no keys at all, so nothing can be called.
    return { settings: behaviour, source: 'byok', byokMode, byokKeyMissing: true };
  }
  return { settings: { ...behaviour, ...platform.ai }, source: 'platform', byokMode, byokKeyMissing: false };
}

/** The org may change its own keys/models (Settings → AI): platform off, or BYOK on for it. */
export function orgMayEditAiKeys(platform: AiPlatformSettings, organizationId: string): boolean {
  return !platform.enabled || byokModeForOrg(platform, organizationId) !== 'off';
}
