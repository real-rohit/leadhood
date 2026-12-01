import type { ComponentType } from 'react';
import type { AppKey } from '@/i18n/app';
import type { Permission } from '@/utils/permissions';

/**
 * Fixed footprints only (no free resize), like macOS / iOS widgets: small 2×2, medium 4×2,
 * large 4×4 and extra large 8×4 grid cells. Cells are square (see `grid.ts`).
 */
export type WidgetSize = 'small' | 'medium' | 'large' | 'xlarge';

export const SIZE_CELLS: Record<WidgetSize, { w: number; h: number }> = {
  small: { w: 2, h: 2 },
  medium: { w: 4, h: 2 },
  large: { w: 4, h: 4 },
  xlarge: { w: 8, h: 4 },
};

export const SIZE_ORDER: WidgetSize[] = ['small', 'medium', 'large', 'xlarge'];

export type WidgetKind =
  | 'clock'
  | 'today'
  | 'funnel'
  | 'target'
  | 'tasks'
  | 'escalations'
  | 'aiSpend'
  | 'calendar'
  | 'note'
  | 'dashboard'
  | 'unreadChats'
  | 'followups'
  | 'needsYou'
  | 'factory'
  | 'calls'
  | 'aiEmployees'
  /** A Widget Studio widget (settings.widgetId). */
  | 'custom'
  | 'platformTenants'
  | 'platformSignups'
  | 'platformAiSpend'
  | 'platformErrors';

/** What a widget body gets. `preview` = rendered inside the Add widget gallery. */
export interface WidgetProps {
  size: WidgetSize;
  /** Per-instance settings (e.g. the clock's second city). */
  settings: Record<string, string>;
  onSettings: (next: Record<string, string>) => void;
  preview?: boolean;
}

export interface WidgetAccess {
  role: string | undefined;
  /** Leadhood Super Admin in their own org (not open as a tenant): platform widgets. */
  platform?: boolean;
  hasPermission: (p: Permission) => boolean;
}

export interface WidgetDef {
  kind: WidgetKind;
  title: AppKey;
  /** One line in the gallery. */
  blurb: AppKey;
  /**
   * What the widget shows and what a click does (one or two short sentences). Shown in the
   * gallery and behind the card's "What is this?" button.
   */
  about?: AppKey;
  sizes: WidgetSize[];
  defaultSize: WidgetSize;
  /** Accent colour token for the icon chip (CSS variable name). */
  accent: string;
  icon: ComponentType<{ size?: number; stroke?: number }>;
  /** Only widgets for data this member can read are offered and shown. */
  canSee: (a: WidgetAccess) => boolean;
  Body: ComponentType<WidgetProps>;
  /** Widget Studio: the widget's own name (shown instead of t(title)). */
  label?: string;
  /** Widget Studio: its own one-line description (instead of t(blurb) and t(about)). */
  blurbText?: string;
  /** Gallery entry key when one kind has many entries (custom widgets: custom:<id>). */
  galleryKey?: string;
  /** Settings a new instance starts with (custom widgets: { widgetId }). */
  presetSettings?: Record<string, string>;
}

/** One widget on the desktop. */
export interface PlacedWidget {
  /** Instance id (the grid item key). */
  i: string;
  kind: WidgetKind;
  size: WidgetSize;
  settings?: Record<string, string>;
}
