import { effectiveAiSettings, isPlatformOnlyMediaVendor, orgMayEditAiKeys, parseAiPlatformSettings, platformOnlyKeysIn, platformOnlyMediaKey } from './ai-platform.util.js';

const ORG = '11111111-1111-4111-8111-111111111111';
const platform = (over: Record<string, unknown> = {}) =>
  parseAiPlatformSettings({
    enabled: true,
    byokMode: 'off',
    ai: { provider: 'gemini', providerKeys: { gemini: 'PLATFORM-G', claude: 'PLATFORM-C' }, model: 'gemini-3.1-flash-lite' },
    ...over,
  });
const orgAi = { followupPolicy: { maxPerDay: 1 }, provider: 'openai', providerKeys: { openai: 'ORG-KEY' }, model: 'gpt-4o-mini' };

describe('effectiveAiSettings', () => {
  it('platform off: the org keeps its own settings', () => {
    const r = effectiveAiSettings(orgAi, platform({ enabled: false }), ORG);
    expect(r.source).toBe('org');
    expect(r.settings.providerKeys.openai).toBe('ORG-KEY');
  });

  it('platform on, BYOK off: platform keys + models, org behaviour kept, org keys ignored', () => {
    const r = effectiveAiSettings(orgAi, platform(), ORG);
    expect(r.source).toBe('platform');
    expect(r.settings.providerKeys).toEqual({ gemini: 'PLATFORM-G', claude: 'PLATFORM-C' });
    expect(r.settings.model).toBe('gemini-3.1-flash-lite');
    expect(r.settings.followupPolicy).toEqual({ maxPerDay: 1 });
  });

  it('BYOK optional with an own key: the org keys (no platform keys at all)', () => {
    const r = effectiveAiSettings(orgAi, platform({ byokMode: 'optional' }), ORG);
    expect(r.source).toBe('byok');
    expect(r.settings.providerKeys).toEqual({ openai: 'ORG-KEY' });
  });

  it('BYOK optional without a key: platform keys', () => {
    const r = effectiveAiSettings({ followupPolicy: {} }, platform({ byokMode: 'optional' }), ORG);
    expect(r.source).toBe('platform');
  });

  it('BYOK required without a key: no keys, flagged missing', () => {
    const r = effectiveAiSettings({}, platform({ byokOrgs: { [ORG]: 'required' } }), ORG);
    expect(r.byokKeyMissing).toBe(true);
    expect(r.settings.providerKeys).toBeUndefined();
  });

  it('per-org override wins over the platform mode', () => {
    const p = platform({ byokMode: 'required', byokOrgs: { [ORG]: 'off' } });
    expect(effectiveAiSettings({}, p, ORG).source).toBe('platform');
    expect(orgMayEditAiKeys(p, ORG)).toBe(false);
    expect(orgMayEditAiKeys(p, '22222222-2222-4222-8222-222222222222')).toBe(true);
  });

  it('bad saved values fall back to safe defaults', () => {
    const p = parseAiPlatformSettings({ enabled: 'yes', byokMode: 'maybe', byokOrgs: { notAnId: 'off' } });
    expect(p).toEqual({ enabled: false, heygenPlatform: false, byokMode: 'off', byokOrgs: {}, ai: {} });
  });
});

describe('platform-only media vendors (Higgsfield, HeyGen)', () => {
  const u = { isPlatformOnlyMediaVendor, platformOnlyKeysIn, platformOnlyMediaKey };
  it('names the vendors an org may not save a key for', () => {
    expect(u.platformOnlyKeysIn({ heygen: 'k', elevenlabs: 'x' })).toEqual(['heygen']);
    expect(u.platformOnlyKeysIn('{"higgsfield":"a:b"}')).toEqual(['higgsfield']);
    expect(u.platformOnlyKeysIn({ fal: 'x' })).toEqual([]);
    expect(u.platformOnlyKeysIn('nope')).toEqual([]);
  });
  it('reads only the platform key', () => {
    expect(u.platformOnlyMediaKey({ ai: { mediaKeys: { higgsfield: ' id:sec ' } } }, 'higgsfield')).toBe('id:sec');
    expect(u.platformOnlyMediaKey({ ai: {} }, 'heygen')).toBe('');
    expect(u.isPlatformOnlyMediaVendor('kling')).toBe(false);
  });
});
