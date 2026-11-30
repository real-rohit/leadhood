/**
 * Phone-app screens that show a "How it works" button (platform=app). Keep in step with
 * `GuideScreens` in `mobile/lib/features/guide_videos/guide_videos.dart`. Web pages use the route keys of
 * `components/mcp-hints/hints.ts` instead (e.g. `/dashboard/social/studio`).
 */
export const APP_GUIDE_SCREENS: { key: string; label: string }[] = [
  { key: 'app.video-studio', label: 'App: Video Studio (list of videos)' },
  { key: 'app.video-studio.project', label: 'App: Video Studio (one video)' },
];

/** Suggested chapters, in the order players list them. */
export const GUIDE_CHAPTERS = ['overview', 'create', 'edit', 'delete', 'share', 'settings', 'tips'];

/**
 * Web in-page "How it works" slots (GuideVideoSlot) with their own feature key, offered next to the
 * page keys: one panel or block of a page rather than the whole page.
 */
export const WEB_SECTION_GUIDE_KEYS: string[] = [
  'trading-today',
  'trading-deal',
  'trading-settings',
  'trading-negotiation',
  'trading-relay',
  'trading-close',
  'trading-qc',
];
