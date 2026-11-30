/** Super Admin → Platform Control API (backend modules/platform-control). */
import api from '@/utils/api';

export type TemplateMode = 'copy' | 'linked';

export type TemplateArea = {
  key: string;
  label: string;
  group: 'ai' | 'sales' | 'nurture' | 'catalog' | 'operations' | 'messaging' | 'team';
  kind: 'item' | 'settings';
  fields: string[];
  tools: { create: string | null; update: string; read: string | null };
};

export type PlatformTemplate = {
  id: string;
  area: string;
  areaLabel: string;
  name: string;
  description: string | null;
  currentVersion: number;
  archivedAt: string | null;
  updatedAt: string;
  tenants: number;
  linked: number;
  behind: number;
  failed: number;
};

export type TemplateVersion = {
  id: string;
  version: number;
  payload: Record<string, unknown>;
  note: string | null;
  createdAt: string;
};

export type TemplateAssignment = {
  id: string;
  organizationId: string;
  organizationName: string;
  mode: TemplateMode;
  version: number;
  targetId: string | null;
  overrides: string[];
  status: 'active' | 'detached' | 'failed';
  error: string | null;
  lastAppliedAt: string;
};

export type TemplateDetail = {
  template: PlatformTemplate & { kind: 'item' | 'settings' };
  fields: string[];
  versions: TemplateVersion[];
  assignments: TemplateAssignment[];
};

export type OrgPushResult = {
  organizationId: string;
  organizationName?: string;
  op: 'create' | 'update' | 'skip';
  /** What the tenant had before (null = nothing from this template): undo pushes it back. */
  fromVersion: number | null;
  fromMode: TemplateMode | null;
  changes: string[];
  kept: string[];
  mode: TemplateMode;
  version: number;
  ok: boolean;
  error?: string;
};

export type PushInput = {
  organizationIds?: string[];
  all?: boolean;
  mode: TemplateMode;
  version?: number;
  force?: boolean;
};

export type PlatformPulse = {
  generatedAt: string;
  tenants: { total: number; active: number; trial: number; expired: number; suspended: number; other: number };
  signups: { last7Days: number; last30Days: number };
  aiSpendUsd: { today: number; last30Days: number };
  errors: { toolErrors24h: number; failedPushes: number };
  accessEvents7d: number;
};

export type AccessLogItem = {
  id: string;
  organizationId: string;
  organizationName: string | null;
  channel: 'web' | 'mcp' | 'template';
  action: string;
  summary: string | null;
  success: boolean;
  metadata: Record<string, unknown>;
  createdAt: string;
  actorName: string | null;
};

export type AccessLogPage = { items: AccessLogItem[]; nextBefore: string | null };

export type TenantRow = {
  id: string;
  name: string;
  slug: string;
  createdAt: string;
  subscription?: { status?: string; plan?: string | null; daysRemaining?: number | null } | null;
  membersCount: number;
  leads7d: number;
  messages7d: number;
  lastActivityAt: string | null;
  whatsapp: { total: number; connected: number };
  aiCost30d: number;
};

export const PC_KEYS = {
  all: ['platform-control'] as const,
  pulse: ['platform-control', 'pulse'] as const,
  areas: ['platform-control', 'areas'] as const,
  templates: (area?: string) => ['platform-control', 'templates', area ?? 'all'] as const,
  template: (id: string) => ['platform-control', 'template', id] as const,
  log: (org?: string, channel?: string) => ['platform-control', 'log', org ?? 'all', channel ?? 'all'] as const,
  tenants: ['platform-control', 'tenants'] as const,
  orgTemplates: (id: string) => ['platform-control', 'org-templates', id] as const,
};

const base = '/platform-control';

export const platformControlApi = {
  pulse: () => api.get<PlatformPulse>(`${base}/pulse`),
  areas: () => api.get<{ areas: TemplateArea[] }>(`${base}/areas`),
  templates: (area?: string) =>
    api.get<{ templates: PlatformTemplate[] }>(`${base}/templates${area ? `?area=${encodeURIComponent(area)}` : ''}`),
  template: (id: string) => api.get<TemplateDetail>(`${base}/templates/${id}`),
  create: (body: { area: string; name: string; description?: string; payload: Record<string, unknown>; note?: string }) =>
    api.post<{ templateId: string; version: number; ignoredFields: string[] }>(`${base}/templates`, body),
  saveVersion: (id: string, body: { payload: Record<string, unknown>; note?: string; name?: string; description?: string }) =>
    api.post<{ templateId: string; version: number; ignoredFields: string[] }>(`${base}/templates/${id}/versions`, body),
  capture: (body: { area: string; organizationId: string; targetId?: string }) =>
    api.post<{ area: string; payload: Record<string, unknown> }>(`${base}/templates/capture`, body),
  preview: (id: string, body: PushInput) =>
    api.post<{ results: OrgPushResult[]; version: number; mode: TemplateMode }>(`${base}/templates/${id}/preview`, body),
  push: (id: string, body: PushInput) =>
    api.post<{ applied: number; failed: number; results: OrgPushResult[] }>(`${base}/templates/${id}/push`, body),
  sync: (id: string, dryRun = false) =>
    api.post<{ applied: number; failed: number; dryRun: boolean; results: OrgPushResult[] }>(`${base}/templates/${id}/sync`, { dryRun }),
  rollback: (id: string, version: number, dryRun = false) =>
    api.post<{ currentVersion: number; dryRun?: boolean; sync: { applied: number; failed: number; results: OrgPushResult[] } }>(
      `${base}/templates/${id}/rollback/${version}`,
      { dryRun },
    ),
  archive: (id: string, archived: boolean) => api.post(`${base}/templates/${id}/archive`, { archived }),
  detach: (assignmentId: string) => api.post(`${base}/assignments/${assignmentId}/detach`, {}),
  refresh: (assignmentId: string) =>
    api.post<{ overrides: string[]; missing: boolean }>(`${base}/assignments/${assignmentId}/refresh`, {}),
  orgTemplates: (orgId: string) =>
    api.get<Array<{ assignmentId: string; templateId: string; name: string; area: string; currentVersion: number; version: number; mode: TemplateMode; status: string; overrides: string[] }>>(
      `${base}/organizations/${orgId}/templates`,
    ),
  log: (opts: { organizationId?: string; channel?: string; before?: string }) => {
    const q = new URLSearchParams();
    if (opts.organizationId) q.set('organizationId', opts.organizationId);
    if (opts.channel) q.set('channel', opts.channel);
    if (opts.before) q.set('before', opts.before);
    const s = q.toString();
    return api.get<AccessLogPage>(`${base}/access-log${s ? `?${s}` : ''}`);
  },
  tenants: () => api.get<{ organizations: TenantRow[] }>('/admin/organizations'),
  /** The org's own view (owner / admin of the active org). */
  myAccessLog: (opts: { channel?: string; before?: string } = {}) => {
    const q = new URLSearchParams();
    if (opts.channel) q.set('channel', opts.channel);
    if (opts.before) q.set('before', opts.before);
    const s = q.toString();
    return api.get<AccessLogPage>(`/platform-access-log${s ? `?${s}` : ''}`);
  },
};
