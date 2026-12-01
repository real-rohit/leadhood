import type { Playbook } from '../playbook.types.js';
import { aiKeySaved, str } from './checks.js';

/** #2 by value: the Gemini key (photos, audio, search). A deep link, a paste, a live test. */
export const GEMINI_KEY: Playbook = {
  key: 'gemini_key',
  title: 'Add the Gemini key',
  summary:
    'Make a free Gemini API key in Google AI Studio and paste it; Leadhood tests it before saving.',
  surface: 'phone',
  roles: ['owner', 'admin'],
  startUrl: 'https://aistudio.google.com/apikey',
  settingsPage: '/dashboard/settings/organization/ai',
  order: 2,
  steps: [
    {
      id: 'open_ai_studio',
      title: 'Open Google AI Studio and sign in',
      help: 'Sign in with the Google account of the business, then press "Create API key" and copy it.',
      kind: 'human',
      humanOnly: 'sign_in',
      link: 'https://aistudio.google.com/apikey',
    },
    {
      id: 'paste_key',
      title: 'Paste the key here',
      help: 'The key is tested with Google first and saved only if it works. Nobody can read it back, not even the AI.',
      kind: 'action',
      fields: [
        {
          key: 'apiKey',
          label: 'Gemini API key',
          kind: 'secret',
          required: true,
          placeholder: 'AIza…',
        },
      ],
      secret: { saveAs: 'gemini_key', field: 'apiKey' },
      action: {
        calls: (ctx) => [
          {
            tool: 'update_ai_model_settings',
            args: () =>
              str(ctx.input.apiKey)
                ? { providerKeys: { gemini: str(ctx.input.apiKey) } }
                : null,
            label: () => 'Save the Gemini key',
          },
        ],
      },
      check: aiKeySaved('gemini'),
    },
  ],
  finalCheck: aiKeySaved('gemini'),
};
