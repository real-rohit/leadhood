import type { Playbook } from '../playbook.types.js';
import { aiKeySaved, str } from './checks.js';

/**
 * #8 by value: the Claude key. console.anthropic.com is guide-only: the helper highlights, the person
 * signs in, pays and copies. "Save this key" (side panel, a human click) or a paste here saves it with
 * update_ai_model_settings; the model never sees the key.
 */
export const CLAUDE_KEY: Playbook = {
  key: 'claude_key',
  title: 'Add the Claude key',
  summary:
    'Make a Claude API key on console.anthropic.com; the helper shows where to click, you sign in and pay.',
  surface: 'desktop',
  guideOnly: true,
  roles: ['owner', 'admin'],
  startUrl: 'https://console.anthropic.com/settings/keys',
  settingsPage: '/dashboard/settings/organization/ai',
  order: 9,
  steps: [
    {
      id: 'sign_in',
      title: 'Sign in to console.anthropic.com',
      help: 'Sign in with the business email.',
      kind: 'human',
      humanOnly: 'sign_in',
      link: 'https://console.anthropic.com/settings/keys',
    },
    {
      id: 'billing',
      title: 'Add credits',
      help: 'Settings → Billing: add a card and buy credits. Only you can pay.',
      kind: 'human',
      humanOnly: 'pay',
      optional: true,
      link: 'https://console.anthropic.com/settings/billing',
    },
    {
      id: 'create_key',
      title: 'Create the key',
      help: 'The helper highlights "Create Key". Name it Leadhood and copy it.',
      kind: 'browser',
    },
    {
      id: 'save_key',
      title: 'Save the key in Leadhood',
      help: 'Press "Save this key" in the side panel, or paste it here. It is tested with Anthropic first and never shown again.',
      kind: 'action',
      fields: [
        {
          key: 'apiKey',
          label: 'Claude API key',
          kind: 'secret',
          required: true,
          placeholder: 'sk-ant-…',
        },
      ],
      secret: { saveAs: 'claude_key', field: 'apiKey' },
      action: {
        calls: (ctx) => [
          {
            tool: 'update_ai_model_settings',
            args: () =>
              str(ctx.input.apiKey)
                ? { providerKeys: { claude: str(ctx.input.apiKey) } }
                : null,
            label: () => 'Save the Claude key',
          },
        ],
      },
      check: aiKeySaved('claude'),
    },
  ],
  finalCheck: aiKeySaved('claude'),
};
