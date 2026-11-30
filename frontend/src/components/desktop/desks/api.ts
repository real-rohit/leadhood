'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import api from '@/utils/api';
import type { AppKey } from '@/i18n/app';
import type { WidgetKind, WidgetSize } from '../widgets/types';

/** Widget kinds a desk may hold (the backend's DESK_WIDGET_KINDS). */
export const DESK_WIDGET_KINDS: WidgetKind[] = ['today', 'funnel', 'target', 'tasks', 'escalations', 'aiSpend', 'calendar', 'clock'];
export const DESK_ROLES = ['owner', 'admin', 'manager', 'agent'] as const;

/** kind 'custom': a Widget Studio widget, by widgetId. */
export type DeskWidget = { kind: WidgetKind; size: WidgetSize; widgetId?: string };

export interface DashboardDesk {
  id: string;
  name: string;
  icon: string | null;
  preset: 'factory' | 'calling' | 'owner' | null;
  dashboardIds: string[];
  widgets: DeskWidget[];
  roles: string[];
  userIds: string[];
  order: number;
}

/** A desk as this member sees it: only the dashboards they may open. */
export type MyDesk = DashboardDesk & { dashboards: { id: string; name: string; icon: string | null }[] };

export type MyDesks = { canManage: boolean; saved: boolean; assigned: string[]; desks: MyDesk[] };
export type AllDesks = { saved: boolean; desks: (DashboardDesk & { givenTo: string[] })[] };

export const DESKS_KEY = ['dashboard-desks'] as const;

export const desksApi = {
  mine: () => api.get<MyDesks>('/dashboard-desks'),
  all: () => api.get<AllDesks>('/dashboard-desks/all'),
  save: (desk: Partial<DashboardDesk> & { name: string }) =>
    desk.id ? api.put<DashboardDesk>(`/dashboard-desks/${desk.id}`, desk) : api.post<DashboardDesk>('/dashboard-desks', desk),
  remove: (id: string) => api.delete<{ ok: boolean }>(`/dashboard-desks/${id}`),
  assign: (id: string, userId: string, give = true) => api.post(`/dashboard-desks/${id}/assign`, { userId, give }),
};

export function useMyDesks(enabled = true) {
  return useQuery<MyDesks>({ queryKey: [...DESKS_KEY, 'mine'], queryFn: desksApi.mine, enabled, staleTime: 60_000, retry: 1 });
}

export function useAllDesks(enabled = true) {
  return useQuery<AllDesks>({ queryKey: [...DESKS_KEY, 'all'], queryFn: desksApi.all, enabled, staleTime: 30_000 });
}

export function useDeskMutations() {
  const qc = useQueryClient();
  const done = () => qc.invalidateQueries({ queryKey: DESKS_KEY });
  return {
    save: useMutation({ mutationFn: desksApi.save, onSuccess: done }),
    remove: useMutation({ mutationFn: desksApi.remove, onSuccess: done }),
    assign: useMutation({ mutationFn: (v: { id: string; userId: string; give: boolean }) => desksApi.assign(v.id, v.userId, v.give), onSuccess: done }),
  };
}

const PRESET_NAME: Record<NonNullable<DashboardDesk['preset']>, { english: string; key: AppKey }> = {
  owner: { english: 'Owner desk', key: 'webDesktopDesks.preset.owner' },
  factory: { english: 'Factory desk', key: 'webDesktopDesks.preset.factory' },
  calling: { english: 'Calling desk', key: 'webDesktopDesks.preset.calling' },
};

/** A preset keeps its translated name until the owner renames it. */
export function deskName(desk: Pick<DashboardDesk, 'name' | 'preset'>, t: (k: AppKey) => string): string {
  const p = desk.preset ? PRESET_NAME[desk.preset] : null;
  return p && desk.name === p.english ? t(p.key) : desk.name;
}

/** Space ids in the Spaces strip: `desk:<id>` (employees keep their own ids). */
export const DESK_SPACE = 'desk:';
export const deskSpaceId = (id: string) => `${DESK_SPACE}${id}`;
export const isDeskSpace = (id: string | null | undefined): id is string => !!id && id.startsWith(DESK_SPACE);

/** The desk a spoken name means ("factory", "Factory desk", "calling team"…), or null. */
export function findDesk<T extends Pick<DashboardDesk, 'id' | 'name' | 'preset'>>(desks: T[], words: string): T | null {
  const key = (s: string) => s.toLowerCase().replace(/\bdesk\b/g, '').replace(/[^a-z0-9]+/g, '');
  const q = key(words);
  if (!q) return null;
  return (
    desks.find((d) => key(d.name) === q || d.preset === q) ??
    desks.find((d) => key(d.name).startsWith(q)) ??
    desks.find((d) => key(d.name).includes(q) || q.includes(key(d.name))) ??
    null
  );
}
