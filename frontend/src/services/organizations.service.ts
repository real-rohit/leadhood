import { api } from '../utils/api';

export const OrganizationsService = {
  getSettings: () => api.get<Record<string, any>>('organizations/settings'),
  updateSettings: (settings: Record<string, any>) =>
    api.patch('organizations/settings', settings),
  uploadLogo: (payload: {
    fileName: string;
    mimeType: string;
    base64Data: string;
  }) => api.post<{ logoUrl: string }>('organizations/logo', payload),
  /**
   * The signed-in member's own AI Agent switches (backend SELF_APP_KEYS): aiAgentSounds,
   * aiAgentMotion, aiAgentVoice, aiAgentQuiet ({ kind: { until } | null }, ≤ 7 days) and
   * aiAgentSkipPrepUntil. Returns the resolved app config.
   */
  updateMyAppSettings: (app: Record<string, unknown>) =>
    api.patch<Record<string, unknown>>('organizations/members/me', { app }),
};
