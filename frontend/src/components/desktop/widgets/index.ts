export { DesktopWidgets, AGENT_CELL, type DesktopWidgetsProps } from './DesktopWidgets';
export { WidgetGallery } from './WidgetGallery';
export { WIDGETS, WIDGET_BY_KIND, WIDGET_APP } from './registry';
export { widgetBus, OPEN_APP_EVENT, OPEN_AGENT_EVENT, ADD_CUSTOM_WIDGET_EVENT } from './bridge';
export { storageKey } from './layout-store';
export type { WidgetKind, WidgetSize, PlacedWidget, WidgetDef } from './types';
export { vq, useLiveInvalidate, type ChangeEvent, type LiveEntity } from '@/lib/live/live-bus';
export { sendWidgetCommand, WIDGET_COMMAND_EVENT, type WidgetCommand } from './commands';
