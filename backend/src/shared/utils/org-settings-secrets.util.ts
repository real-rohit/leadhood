import { maskSecret } from './channel-secrets.util.js';
import { cleanAiSettingsSave, publicAiSettings } from '../../modules/ai/utils/ai-model-settings.util.js';

/**
 * Org settings JSON for the browser (GET / PATCH /organizations/settings): the AI keys and the
 * product API key never leave the server. Reads get hasApiKey + a masked hint; see
 * keepOrgSettingsSecrets for saves.
 */
export function redactOrgSettingsSecrets<T extends Record<string, any>>(settings: T): T {
  if (!settings || typeof settings !== 'object') return settings;
  const out: Record<string, any> = { ...settings };
  if (out.aiSettings && typeof out.aiSettings === 'object') {
    out.aiSettings = publicAiSettings(out.aiSettings);
  }
  const productApi = out.externalIntegrations?.productApi;
  if (productApi && typeof productApi === 'object') {
    out.externalIntegrations = {
      ...out.externalIntegrations,
      productApi: {
        ...productApi,
        apiKey: maskSecret(productApi.apiKey),
        hasApiKey: Boolean(String(productApi.apiKey || '').trim()),
      },
    };
  }
  return out as T;
}

/**
 * A settings save from the browser: a blank or masked ("••••x9Kq") key keeps the saved key.
 * Returns the update with the stored keys put back where nothing new was typed.
 */
export function keepOrgSettingsSecrets(
  update: Record<string, any>,
  current: Record<string, any> | null | undefined,
): Record<string, any> {
  const out: Record<string, any> = { ...update };
  if (out.aiSettings && typeof out.aiSettings === 'object') {
    out.aiSettings = { ...(current?.aiSettings || {}), ...cleanAiSettingsSave(out.aiSettings) };
  }
  const sent = out.externalIntegrations?.productApi;
  if (sent && typeof sent === 'object') {
    const typed = String(sent.apiKey ?? '').trim();
    const { hasApiKey: _drop, ...rest } = sent;
    out.externalIntegrations = {
      ...out.externalIntegrations,
      productApi: {
        ...rest,
        apiKey: !typed || typed.startsWith('••••')
          ? (current?.externalIntegrations?.productApi?.apiKey ?? '')
          : typed,
      },
    };
  }
  return out;
}
