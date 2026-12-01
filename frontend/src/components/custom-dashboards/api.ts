import api from '@/utils/api';

export type DashboardSource = 'claude' | 'chatgpt' | 'other';

export type CustomDashboardSummary = {
  id: string;
  name: string;
  description: string | null;
  /** Chosen theme icon (null = automatic). */
  icon: string | null;
  /** What to show: the chosen icon, else one from a leading emoji in the name, else chart-pie. */
  displayIcon: string;
  /** The name without its leading emoji. */
  displayName: string;
  source: DashboardSource;
  visibleToRoles: string[];
  /** Chosen members (besides owner/admin); with visibleToRoles either one matching is enough. */
  visibleToUserIds: string[];
  pinned: boolean;
  /** Also listed in the mobile app (off = web only). */
  showInApp: boolean;
  /** Owner's folder on the list page (only owner / admin get it; null = ungrouped). */
  groupName: string | null;
  version: number;
  sizeBytes: number;
  createdAt: string;
  updatedAt: string;
  updatedByName: string | null;
};

export type CustomDashboard = CustomDashboardSummary & { html: string; canManage: boolean };

export type DashboardVersion = {
  id: string;
  version: number;
  note: string | null;
  sizeBytes: number;
  createdAt: string;
  createdByName: string | null;
};

export type DashboardInput = {
  name?: string;
  description?: string;
  /** null = back to automatic. */
  icon?: string | null;
  html?: string;
  note?: string;
  source?: DashboardSource;
  visibleToRoles?: string[];
  visibleToUserIds?: string[];
  pinned?: boolean;
  showInApp?: boolean;
  /** null / '' = ungrouped. */
  groupName?: string | null;
};

export const DASHBOARDS_KEY = ['custom-dashboards'] as const;

export const dashboardsApi = {
  list: () =>
    api.get<{ canManage: boolean; dashboards: CustomDashboardSummary[] }>('/custom-dashboards'),
  get: (id: string) => api.get<CustomDashboard>(`/custom-dashboards/${id}`),
  create: (body: DashboardInput) => api.post<CustomDashboard>('/custom-dashboards', body),
  update: (id: string, body: DashboardInput) =>
    api.patch<CustomDashboard>(`/custom-dashboards/${id}`, body),
  remove: (id: string) => api.delete<{ ok: boolean }>(`/custom-dashboards/${id}`),
  renameGroup: (from: string, to: string) =>
    api.post<{ ok: boolean; moved: number; group: string | null }>('/custom-dashboards/groups/rename', { from, to }),
  versions: (id: string) => api.get<DashboardVersion[]>(`/custom-dashboards/${id}/versions`),
  restore: (id: string, version: number) =>
    api.post<CustomDashboard>(`/custom-dashboards/${id}/versions/${version}/restore`),
};

export const SOURCE_LABEL: Record<DashboardSource, string> = {
  claude: 'Claude',
  chatgpt: 'ChatGPT',
  other: 'HTML',
};

export function formatBytes(n: number) {
  if (!n) return '0 KB';
  return n > 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`;
}
