import type { Playbook } from '../playbook.types.js';

/** Guide-only sites (owner decision 2026-11-10): the helper only highlights and explains. */
export const ADS_MANAGER_GUIDE: Playbook = {
  key: 'ads_manager_guide',
  title: 'Ads Manager tour',
  summary:
    'The helper shows where to find your lead ads, budgets and results in Meta Ads Manager. It never clicks.',
  surface: 'desktop',
  guideOnly: true,
  roles: ['owner', 'admin', 'manager'],
  startUrl: 'https://adsmanager.facebook.com/adsmanager/manage/campaigns',
  settingsPage: '/dashboard/meta-ads',
  order: 20,
  steps: [
    {
      id: 'sign_in',
      title: 'Log in to Ads Manager',
      help: 'Log in with the account that runs the ads.',
      kind: 'human',
      humanOnly: 'sign_in',
      link: 'https://adsmanager.facebook.com/adsmanager/manage/campaigns',
    },
    {
      id: 'campaigns',
      title: 'See campaigns, budgets and results',
      help: 'The helper highlights the campaign table, the budget column and the results column.',
      kind: 'browser',
    },
    {
      id: 'lead_forms',
      title: 'Find the lead forms',
      help: 'The helper shows where Instant Forms live, so new leads reach Leadhood.',
      kind: 'browser',
    },
  ],
};

export const FB_FEED_GUIDE: Playbook = {
  key: 'fb_feed_guide',
  title: 'Facebook feed tour',
  summary:
    'The helper shows where Page posts, comments and messages are on facebook.com. It never clicks or types.',
  surface: 'desktop',
  guideOnly: true,
  roles: ['owner', 'admin', 'manager'],
  startUrl: 'https://www.facebook.com/',
  settingsPage: '/dashboard/social?tab=settings',
  order: 21,
  steps: [
    {
      id: 'sign_in',
      title: 'Log in to Facebook',
      help: 'Log in with the account that manages the Page.',
      kind: 'human',
      humanOnly: 'sign_in',
      link: 'https://www.facebook.com/',
    },
    {
      id: 'page_posts',
      title: 'See Page posts and comments',
      help: 'The helper highlights where your Page posts and their comments are.',
      kind: 'browser',
    },
    {
      id: 'inbox',
      title: 'Find the Page inbox',
      help: 'The helper shows where Page messages are; Leadhood answers them once the Page is connected.',
      kind: 'browser',
    },
  ],
};
