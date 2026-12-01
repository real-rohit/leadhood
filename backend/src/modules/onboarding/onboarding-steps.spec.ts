import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { ONBOARDING_SECTIONS } from './onboarding-sections.js';
import {
  ORG_REQUIRED,
  hasGeminiKey,
  withStepKeys,
  type OnboardingStep,
} from './onboarding.service.js';

describe('onboarding steps (phone-only owner)', () => {
  it('needs only steps a phone can finish: no MCP connect', () => {
    expect(ORG_REQUIRED).not.toContain('mcp_connected');
    expect(ORG_REQUIRED).toEqual(
      expect.arrayContaining([
        'company_profile',
        'whatsapp_connected',
        'ai_key',
      ]),
    );
  });

  it('counts the AI key as done only when a Gemini key is saved', () => {
    expect(hasGeminiKey(undefined)).toBe(false);
    expect(hasGeminiKey({ provider: 'openai', apiKey: 'sk-x' })).toBe(false);
    expect(hasGeminiKey({ providerKeys: { claude: 'sk-ant' } })).toBe(false);
    expect(hasGeminiKey({ provider: 'gemini', apiKey: 'AIza1' })).toBe(true);
    expect(hasGeminiKey({ providerKeys: { gemini: 'AIza2' } })).toBe(true);
    expect(
      hasGeminiKey({ fallbackProvider: 'gemini', fallbackApiKey: 'AIza3' }),
    ).toBe(true);
    expect(hasGeminiKey({ providerKeys: { gemini: '  ' } })).toBe(false);
  });

  it('sends i18n keys with every step, and every key has text', () => {
    const file = readFileSync(
      resolve(__dirname, '../../../../frontend/src/i18n/app/webOnboarding.ts'),
      'utf8',
    );
    const ids = [
      ...ORG_REQUIRED,
      'mcp_connected',
      'social_media',
      ...ONBOARDING_SECTIONS.map((s) => s.id),
      'welcome',
      'notifications',
      'call_recordings',
      'inbox_tour',
      'daily_target',
      'agent_profile',
    ];
    const steps = withStepKeys(
      ids.map((id): OnboardingStep => ({
        id,
        title: id,
        description: id,
        done: false,
        required: false,
        href: '/',
        platform: 'both',
      })),
    );
    for (const s of steps) {
      expect(s.titleKey).toBe(`webOnboarding.steps.${s.id}.title`);
      expect({
        key: s.titleKey,
        found: file.includes(`'${s.titleKey}'`),
      }).toEqual({
        key: s.titleKey,
        found: true,
      });
      expect({
        key: s.descKey,
        found: file.includes(`'${s.descKey}'`),
      }).toEqual({
        key: s.descKey,
        found: true,
      });
    }
  });
});
