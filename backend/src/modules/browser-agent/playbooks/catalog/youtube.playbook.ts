import type { Playbook } from '../playbook.types.js';
import { str, youtubeAppSaved, youtubeConnected } from './checks.js';

/** #6 by value: YouTube. Google consoles stay guide-only, so the person makes the OAuth client. */
export const YOUTUBE: Playbook = {
  key: 'youtube',
  title: 'Connect YouTube',
  summary:
    'Use Leadhood’s Google app (or your own OAuth client), then sign in with the channel account.',
  surface: 'phone',
  roles: ['owner', 'admin'],
  startUrl: '/dashboard/social?tab=settings',
  settingsPage: '/dashboard/social?tab=settings',
  order: 7,
  steps: [
    {
      id: 'own_client',
      title: 'Your own Google OAuth client (only if asked)',
      help: 'Needed only when Leadhood’s Google app is not available on this server. In Google Cloud → APIs & Services → Credentials, create an OAuth client (Web application) and paste its id and secret.',
      kind: 'action',
      optional: true,
      link: 'https://console.cloud.google.com/apis/credentials',
      fields: [
        {
          key: 'clientId',
          label: 'OAuth client id',
          kind: 'text',
          required: true,
        },
        {
          key: 'clientSecret',
          label: 'OAuth client secret',
          kind: 'secret',
          required: true,
        },
      ],
      secret: { saveAs: 'google_client_secret', field: 'clientSecret' },
      action: {
        calls: (ctx) => [
          {
            tool: 'social_save_oauth_app',
            args: () =>
              str(ctx.input.clientId) && str(ctx.input.clientSecret)
                ? {
                    provider: 'youtube',
                    clientId: str(ctx.input.clientId),
                    clientSecret: str(ctx.input.clientSecret),
                  }
                : null,
            label: () => 'Save the Google OAuth client for YouTube',
          },
        ],
      },
      check: youtubeAppSaved,
    },
    {
      id: 'connect_channel',
      title: 'Press Connect YouTube and sign in with the channel',
      help: 'Google asks to allow uploads to the channel. Sign in with the account that owns it.',
      kind: 'human',
      humanOnly: 'consent',
      link: '/dashboard/social?tab=settings',
      check: youtubeConnected,
    },
  ],
  finalCheck: youtubeConnected,
};
