import type { Playbook } from '../playbook.types.js';
import { metaCloudConnected, str } from './checks.js';

/**
 * #7 by value: the customer's own Meta app on developers.facebook.com. Owner decision 2026-11-10: the
 * browser helper fills the forms with the person's Approve on every step (approve-every-step site);
 * login, 2FA and business documents stay with the person. Ends with connect_meta_cloud_manual.
 */
export const META_OWN_APP: Playbook = {
  key: 'meta_own_app',
  title: 'WhatsApp Cloud API with your own Meta app',
  summary:
    'The browser helper fills the developers.facebook.com forms; you approve every step and do the logins.',
  surface: 'desktop',
  roles: ['owner', 'admin', 'manager'],
  startUrl: 'https://developers.facebook.com/apps',
  settingsPage: '/dashboard/social?tab=whatsapp',
  order: 8,
  steps: [
    {
      id: 'sign_in',
      title: 'Log in to developers.facebook.com',
      help: 'Log in with the Facebook account that manages the business, including the 2FA code.',
      kind: 'human',
      humanOnly: 'sign_in',
      link: 'https://developers.facebook.com/apps',
    },
    {
      id: 'create_app',
      title: 'Create a Business app and add WhatsApp',
      help: 'The helper fills the app name and contact email and picks the business. You approve each click.',
      kind: 'browser',
      approveEach: true,
    },
    {
      id: 'business_check',
      title: 'Business verification and documents',
      help: 'If Meta asks for documents or a code, do it yourself, then press Continue in the side panel.',
      kind: 'human',
      humanOnly: 'otp',
      optional: true,
    },
    {
      id: 'find_ids',
      title: 'Find the WhatsApp Business Account id and the phone number id',
      help: 'The helper opens WhatsApp → API Setup and shows you both ids. You approve each click.',
      kind: 'browser',
      approveEach: true,
    },
    {
      id: 'system_token',
      title: 'Make a permanent token',
      help: 'In Business settings → System users, add a system user with whatsapp_business_messaging and whatsapp_business_management, then generate the token. Meta asks you to confirm.',
      kind: 'human',
      humanOnly: 'consent',
      link: 'https://business.facebook.com/settings/system-users',
    },
    {
      id: 'connect',
      title: 'Connect the number in Leadhood',
      help: 'Paste the two ids and the token. Leadhood checks the number with Meta and points its webhooks here. The token is never shown again.',
      kind: 'action',
      fields: [
        {
          key: 'wabaId',
          label: 'WhatsApp Business Account id',
          kind: 'text',
          required: true,
        },
        {
          key: 'phoneNumberId',
          label: 'Phone number id',
          kind: 'text',
          required: true,
        },
        {
          key: 'accessToken',
          label: 'Permanent access token',
          kind: 'secret',
          required: true,
        },
      ],
      secret: { saveAs: 'meta_token', field: 'accessToken' },
      action: {
        calls: (ctx) => [
          {
            tool: 'connect_meta_cloud_manual',
            args: () =>
              str(ctx.input.wabaId) &&
              str(ctx.input.phoneNumberId) &&
              str(ctx.input.accessToken)
                ? {
                    wabaId: str(ctx.input.wabaId).replace(/\D/g, ''),
                    phoneNumberId: str(ctx.input.phoneNumberId).replace(
                      /\D/g,
                      '',
                    ),
                    accessToken: str(ctx.input.accessToken),
                  }
                : null,
            label: () => 'Connect the WhatsApp Cloud API number',
          },
        ],
      },
      check: metaCloudConnected,
    },
  ],
  finalCheck: metaCloudConnected,
};
