import type { AppRegistry } from '../useAppRegistry';

/**
 * Widget app ids that are not an app of their own (same table as DesktopShell's ALIASES; the
 * shell may import this one instead of keeping its copy).
 */
export const APP_ALIASES: Record<string, string> = {
  chats: 'inbox',
  analytics: 'dashboard',
  whatsapp: '/dashboard/settings/whatsapp',
  'ai-credits': '/dashboard/settings/billing',
  team: '/dashboard/settings/organization/team',
};

/**
 * The page a widget tap means, for the Classic layout (no app windows): an app id from
 * `widgetBus.openApp` (`inbox`, `tasks`, `custom-dashboards` + `{ dashboardId }`…) or a path.
 * Null when this member has no such app.
 */
export function appHref(registry: Pick<AppRegistry, 'apps' | 'settingsApp'>, id: string, extra?: Record<string, string>): string | null {
  if (id === 'custom-dashboards' && extra?.dashboardId) return `/dashboard/custom-dashboards/${encodeURIComponent(extra.dashboardId)}`;
  const alias = APP_ALIASES[id] ?? id;
  if (alias.startsWith('/')) return alias;
  const app = alias === 'settings' ? registry.settingsApp : registry.apps.find((a) => a.id === alias);
  return app && !app.href.startsWith('#') ? app.href : null;
}
