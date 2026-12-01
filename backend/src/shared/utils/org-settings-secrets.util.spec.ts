import { keepOrgSettingsSecrets, redactOrgSettingsSecrets } from './org-settings-secrets.util.js';
import { cleanAiSettingsSave, publicAiSettings } from '../../modules/ai/utils/ai-model-settings.util.js';

const KEY = 'AIzaSyD-very-secret-key-x9Kq';

describe('API keys never reach the browser (31 Oct 2026)', () => {
  it('AI settings: no key values, only flags and a masked hint', () => {
    const out = publicAiSettings({ provider: 'gemini', apiKey: KEY, fallbackApiKey: 'sk-fallback-123456789', model: 'm' });
    expect(JSON.stringify(out)).not.toContain('secret');
    expect(JSON.stringify(out)).not.toContain('sk-fallback');
    expect(out).toMatchObject({ provider: 'gemini', model: 'm', hasApiKey: true, apiKeyHint: '••••x9Kq', hasFallbackApiKey: true });
    expect(publicAiSettings({})).toMatchObject({ hasApiKey: false, apiKeyHint: null });
  });

  it('AI save: empty or masked key keeps the saved key; a typed key is saved', () => {
    expect(cleanAiSettingsSave({ apiKey: '', model: 'm', hasApiKey: true, apiKeyHint: '••••x9Kq' })).toEqual({ model: 'm' });
    expect(cleanAiSettingsSave({ apiKey: '••••x9Kq' })).toEqual({});
    expect(cleanAiSettingsSave({ apiKey: ' new-key ' })).toEqual({ apiKey: 'new-key' });
  });

  it('org settings: AI and product API keys masked', () => {
    const out = redactOrgSettingsSecrets({
      timezone: 'Asia/Kolkata',
      aiSettings: { apiKey: KEY, provider: 'gemini' },
      externalIntegrations: { productApi: { enabled: true, apiKey: 'prod-api-key-abcd' }, blockBot: { on: true } },
    });
    expect(JSON.stringify(out)).not.toContain('secret');
    expect(JSON.stringify(out)).not.toContain('prod-api-key');
    expect(out.externalIntegrations.productApi).toEqual({ enabled: true, apiKey: '••••abcd', hasApiKey: true });
    expect(out.externalIntegrations.blockBot).toEqual({ on: true });
    expect(out.timezone).toBe('Asia/Kolkata');
  });

  it('org save: masked / blank product key and AI keys keep the stored ones', () => {
    const current = {
      aiSettings: { apiKey: KEY, model: 'old' },
      externalIntegrations: { productApi: { apiKey: 'prod-api-key-abcd' } },
    };
    const kept = keepOrgSettingsSecrets(
      {
        aiSettings: { apiKey: '••••x9Kq', model: 'new' },
        externalIntegrations: { productApi: { enabled: true, apiKey: '••••abcd', hasApiKey: true } },
      },
      current,
    );
    expect(kept.aiSettings).toEqual({ apiKey: KEY, model: 'new' });
    expect(kept.externalIntegrations.productApi).toEqual({ enabled: true, apiKey: 'prod-api-key-abcd' });
    const replaced = keepOrgSettingsSecrets({ externalIntegrations: { productApi: { apiKey: 'brand-new' } } }, current);
    expect(replaced.externalIntegrations.productApi.apiKey).toBe('brand-new');
  });
});
