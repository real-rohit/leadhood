import type { Playbook } from '../playbook.types.js';
import { metaPageConnected } from './checks.js';

/** #6 by value: Instagram and the Facebook Page through Leadhood's Meta login popup. */
export const IG_FB_PAGE: Playbook = {
  key: 'ig_fb_page',
  title: 'Connect Instagram and the Facebook Page',
  summary:
    'Log in with Facebook once so Leadhood can answer Instagram and Page messages and comments.',
  surface: 'phone',
  roles: ['owner', 'admin'],
  startUrl: '/dashboard/social?tab=instagram',
  settingsPage: '/dashboard/social?tab=instagram',
  order: 6,
  steps: [
    {
      id: 'connect_meta_login',
      title: 'Press Connect and allow the Page and Instagram account',
      help: 'Facebook asks which Page and Instagram account Leadhood may use. Tick them and press Continue.',
      kind: 'human',
      humanOnly: 'consent',
      link: '/dashboard/social?tab=instagram',
      check: metaPageConnected,
    },
  ],
  finalCheck: metaPageConnected,
};
