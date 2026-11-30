import { useQuery } from '@tanstack/react-query';
import api from '@/utils/api';
import type { WidgetSize } from '@/components/desktop/widgets/types';

/** Accent families (backend WIDGET_COLORS); each maps to a design token, never a hex. */
export const WIDGET_COLORS = ['navy', 'gold', 'jade', 'terracotta', 'teal', 'rose', 'olive', 'brick', 'stone'] as const;
export type WidgetColor = (typeof WIDGET_COLORS)[number];

export const WIDGET_COLOR_VAR: Record<WidgetColor, string> = {
  navy: 'var(--color-series-1)',
  gold: 'var(--color-series-2)',
  jade: 'var(--color-series-3)',
  terracotta: 'var(--color-series-4)',
  teal: 'var(--color-series-5)',
  rose: 'var(--color-series-6)',
  olive: 'var(--color-series-7)',
  brick: 'var(--color-series-8)',
  stone: 'var(--color-text-secondary)',
};

export const colorVar = (c: string | null | undefined) => WIDGET_COLOR_VAR[(c as WidgetColor) || 'navy'] ?? WIDGET_COLOR_VAR.navy;

export type CustomWidgetSummary = {
  id: string;
  name: string;
  description: string | null;
  icon: string;
  color: WidgetColor;
  sizes: WidgetSize[];
  defaultSize: WidgetSize;
  tools: string[];
  status: 'draft' | 'published';
  visibleToRoles: string[];
  visibleToUserIds: string[];
  sourceDashboardId: string | null;
  version: number;
  createdAt: string;
  updatedAt: string;
  updatedByName: string | null;
};

export type CustomWidget = CustomWidgetSummary & { html: string; prompt: string | null; canManage?: boolean };

export type WidgetVersion = {
  id: string;
  version: number;
  note: string | null;
  prompt: string | null;
  sizes: WidgetSize[] | null;
  sizeBytes: number;
  createdAt: string;
  createdByName: string | null;
};

export type WidgetInput = Partial<
  Pick<CustomWidget, 'name' | 'description' | 'icon' | 'color' | 'html' | 'sizes' | 'defaultSize' | 'tools' | 'status' | 'visibleToRoles' | 'visibleToUserIds'>
> & { note?: string; prompt?: string };

export type WidgetSpec = Pick<CustomWidget, 'name' | 'description' | 'icon' | 'color' | 'sizes' | 'defaultSize' | 'tools' | 'html'> & { key?: string };

export const WIDGETS_KEY = ['custom-widgets'] as const;

export const widgetsApi = {
  /** Published widgets for me (the gallery); with html for rendering. */
  gallery: () => api.get<{ canManage: boolean; widgets: CustomWidget[] }>('/custom-widgets?html=1'),
  /** Widget Studio: every widget, drafts too. */
  studio: () => api.get<{ canManage: boolean; widgets: CustomWidgetSummary[] }>('/custom-widgets?studio=1'),
  get: (id: string) => api.get<CustomWidget>(`/custom-widgets/${id}`),
  create: (body: WidgetInput & { name: string; html: string }) => api.post<CustomWidget>('/custom-widgets', body),
  update: (id: string, body: WidgetInput) => api.patch<CustomWidget>(`/custom-widgets/${id}`, body),
  remove: (id: string) => api.delete<{ ok: boolean }>(`/custom-widgets/${id}`),
  generate: (body: { prompt: string; widgetId?: string; dryRun?: boolean }) =>
    api.post<{ saved: boolean; widget: CustomWidget | WidgetSpec }>('/custom-widgets/generate', body),
  fromDashboard: (dashboardId: string, body: { dryRun?: boolean; publish?: boolean; max?: number } = {}) =>
    api.post<{ dashboardId: string; saved: boolean; skipped: number; widgets: CustomWidget[] }>(`/custom-widgets/from-dashboard/${dashboardId}`, body),
  versions: (id: string) => api.get<WidgetVersion[]>(`/custom-widgets/${id}/versions`),
  version: (id: string, version: number) => api.get<{ html: string; version: number }>(`/custom-widgets/${id}/versions/${version}`),
  restore: (id: string, version: number) => api.post<CustomWidget>(`/custom-widgets/${id}/versions/${version}/restore`),
  place: (id: string, body: { deskId?: string; dashboardId?: string; size?: WidgetSize }) => api.post(`/custom-widgets/${id}/place`, body),
};

/** The published widgets this member may add (gallery, desks, dashboards). */
export function useGalleryWidgets(enabled = true) {
  return useQuery({ queryKey: [...WIDGETS_KEY, 'gallery'], queryFn: widgetsApi.gallery, enabled, staleTime: 60_000, retry: 1 });
}
