'use client';

/**
 * Commands other parts of the Desktop send to the widget grid (Customize desktop, the desktop
 * agent): add / remove / resize a widget, Arrange, Reset, open the gallery or edit mode.
 * DesktopWidgets listens; nothing happens when it is not on screen.
 */
import type { WidgetKind, WidgetSize } from './types';

export const WIDGET_COMMAND_EVENT = 'vq-desktop:widget-command';

export type WidgetCommand =
  | { action: 'add'; kind: WidgetKind; size?: WidgetSize }
  | { action: 'remove'; kind: WidgetKind }
  | { action: 'resize'; kind: WidgetKind; size: WidgetSize }
  | { action: 'arrange' | 'reset' | 'gallery' | 'edit' | 'done' };

export function sendWidgetCommand(cmd: WidgetCommand) {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent<WidgetCommand>(WIDGET_COMMAND_EVENT, { detail: cmd }));
}
