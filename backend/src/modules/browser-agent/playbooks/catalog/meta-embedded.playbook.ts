import type { Playbook } from '../playbook.types.js';
import { metaCloudConnected } from './checks.js';

/** #5 by value: WhatsApp Cloud API through Meta's Embedded Signup popup (MetaCloudConnectPanel). */
export const META_EMBEDDED: Playbook = {
  key: 'meta_embedded',
  title: 'Connect WhatsApp Cloud API (Meta popup)',
  summary:
    "Connect an official WhatsApp Business number through Meta's own sign-up window.",
  surface: 'phone',
  roles: ['owner', 'admin', 'manager'],
  startUrl: '/dashboard/social?tab=whatsapp&connect=meta',
  settingsPage: '/dashboard/social?tab=whatsapp',
  order: 5,
  steps: [
    {
      id: 'open_meta_panel',
      title: 'Open the Meta panel and press Connect with Meta',
      help: 'Meta opens its own window: log in to Facebook, pick or create the business, and add the number. Leadhood never sees the password.',
      kind: 'human',
      humanOnly: 'consent',
      link: '/dashboard/social?tab=whatsapp&connect=meta',
      check: metaCloudConnected,
    },
  ],
  finalCheck: metaCloudConnected,
};
