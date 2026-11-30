'use client';

/**
 * Talks to the Desktop shell without importing it.
 *
 * The core session publishes `components/desktop/types.ts` with a `desktopBus`
 * (`openApp(id)` / `openAgent(prompt?)`). Until that lands, widgets fire the same two intents as
 * window events, so the shell can listen for them with no import cycle:
 *   - `vq-desktop:open-app`   detail `{ id: string }`
 *   - `vq-desktop:open-agent` detail `{ prompt?: string }`
 * TODO(desktop-os): switch to `desktopBus` from `../types` once the core branch is merged.
 */
export const OPEN_APP_EVENT = 'vq-desktop:open-app';
export const OPEN_AGENT_EVENT = 'vq-desktop:open-agent';
/** detail `{ widgetId, size? }`: put a Widget Studio widget on my desktop (DesktopWidgets). */
export const ADD_CUSTOM_WIDGET_EVENT = 'vq-desktop:add-widget';

/** App ids a widget can open (the shell maps them to its windows / routes). */
export type WidgetAppId =
  | 'inbox'
  | 'leads'
  | 'tasks'
  | 'calendar'
  | 'escalations'
  | 'ai-credits'
  | 'analytics'
  | 'custom-dashboards';

export const widgetBus = {
  openApp(id: WidgetAppId | string, extra?: Record<string, string>) {
    if (typeof window === 'undefined') return;
    window.dispatchEvent(new CustomEvent(OPEN_APP_EVENT, { detail: { id, ...extra } }));
  },
  addCustomWidget(widgetId: string, size?: string) {
    if (typeof window === 'undefined') return;
    window.dispatchEvent(new CustomEvent(ADD_CUSTOM_WIDGET_EVENT, { detail: { widgetId, size } }));
  },
  openAgent(prompt?: string) {
    if (typeof window === 'undefined') return;
    window.dispatchEvent(new CustomEvent(OPEN_AGENT_EVENT, { detail: { prompt } }));
  },
};
