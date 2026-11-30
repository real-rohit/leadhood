/**
 * Outside MCP services the CRM can connect to (Settings → Connected Apps). Adding a service is
 * one entry here plus the feature that uses it: the page, OAuth connect, token storage and
 * refresh, status, tool list and activity log come from the generic module.
 *
 * Owner rule (2026-11-03): OAuth over the service's MCP only. Never add an API-key route or an
 * API-key fallback — on HeyGen that bills the far pricier API wallet instead of plan credits.
 * Names, descriptions and setting labels live in the web i18n (webSettings.connectedApps.*).
 */

export type ConnectedAppSettingField =
  | {
      key: string;
      type: 'number';
      min: number;
      max: number;
      /** null = no limit */
      defaultValue: number | null;
    }
  | {
      key: string;
      type: 'select';
      options: string[];
      defaultValue: string;
    };

export interface ConnectedAppProvider {
  key: string;
  name: string;
  /** Streamable HTTP MCP endpoint. The OAuth server is found from its metadata. */
  mcpUrl: string;
  scopes: string[];
  website: string;
  /**
   * Tools the CRM may call. Anything else the server lists is shown but never called. Empty
   * until the feature that uses the service is built and its tool names are checked.
   */
  allowedTools: string[];
  settings: ConnectedAppSettingField[];
}

export const CONNECTED_APP_PROVIDERS: ConnectedAppProvider[] = [
  {
    key: 'heygen',
    name: 'HeyGen',
    mcpUrl: 'https://mcp.heygen.com/mcp/v1/',
    scopes: ['openid', 'profile', 'email'],
    website: 'https://www.heygen.com',
    // Read-only lookups + one talking-avatar video. Tool names checked against HeyGen's live
    // tools/list on 2026-11-03.
    allowedTools: [
      'get_current_user',
      'list_avatar_looks',
      'list_voices',
      'create_video_from_avatar',
      'get_video',
      // Video Studio "Translate" (video-studio/translate): a finished video into another
      // language, with lip sync. Checked against HeyGen's tools/list on 2026-11-12.
      'list_video_translation_languages',
      'create_video_translation',
      'get_video_translation',
      // "Add an avatar → Video" (heygen-videos/twins): a digital twin from uploaded footage and
      // HeyGen's consent link for the person in it. Owner / admin only (the service checks).
      'create_digital_twin',
      'create_avatar_consent',
      // Training state of an avatar made from Leadhood (twin / photo), and "Add an avatar → Photo".
      'get_avatar_group',
      'get_avatar_look',
      'create_photo_avatar',
      // Video Studio avatar videos: the script spoken in the avatar's own HeyGen voice (Listen,
      // test clip, full clip). Checked against HeyGen's tools/list on 2026-11-19.
      'create_speech_without_player',
    ],
    settings: [
      {
        key: 'monthlyMinuteCap',
        type: 'number',
        min: 0,
        max: 10000,
        defaultValue: null,
      },
      {
        key: 'whoCanUse',
        type: 'select',
        options: ['owner_admin', 'all_members'],
        defaultValue: 'owner_admin',
      },
    ],
  },
];

export function findProvider(key: string): ConnectedAppProvider | undefined {
  return CONNECTED_APP_PROVIDERS.find((p) => p.key === key);
}

export function providerDefaults(
  provider: ConnectedAppProvider,
): Record<string, unknown> {
  return Object.fromEntries(
    provider.settings.map((f) => [f.key, f.defaultValue]),
  );
}
