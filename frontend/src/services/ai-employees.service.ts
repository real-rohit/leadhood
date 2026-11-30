import type { EmployeeCharacter } from '@/components/desktop/face/character';
import api from '@/utils/api';
import type { AssistantBlock } from './assistant.service';

/** AI Employees (docs/ai-agent/brief-and-ai-employees-spec.md, Part B). */

export type EmployeeDutyKind = 'check_in' | 'audit' | 'report' | 'task';
export type EmployeeDuty = { id: string; kind: EmployeeDutyKind; at: string; days: string[]; on: boolean; text?: string | null };
export type EmployeeAvatar = { icon: string; color: string };
export type EmployeeTemplateKey = 'sales_supervisor' | 'followup_desk' | 'quality_auditor' | 'blank';

export type AiEmployee = {
  id: string;
  name: string;
  title: string;
  avatar: EmployeeAvatar;
  /** Face + personality (server fills role defaults; desktop/face/character.ts mirrors them). */
  character?: EmployeeCharacter;
  job: string;
  reportsTo: Array<{ userId: string; name: string }>;
  watches: { userIds: string[]; teamIds: string[]; aiBotChats?: boolean };
  watched: Array<{ userId: string; name: string }>;
  duties: EmployeeDuty[];
  /** Its tool pack; what it may do with it is its grants (Powers tab). */
  tools: { read: true; pack?: string | null };
  customerContact: false;
  dailyBudgetUsd: number;
  status: 'active' | 'paused';
  template: string | null;
  createdAt: string;
  updatedAt: string;
  spendTodayUsd: number;
  spendWeekUsd: number;
  lastRunAt: string | null;
  lastReportAt: string | null;
  lastReport: string | null;
};

export type EmployeeSetupInput = {
  template?: EmployeeTemplateKey;
  name?: string;
  title?: string;
  avatar?: EmployeeAvatar;
  job?: string;
  reportsTo?: string[];
  watches?: { userIds: string[]; teamIds: string[]; aiBotChats?: boolean };
  /** v2 tool pack ('' = by template). */
  toolPack?: string;
  duties?: EmployeeDuty[];
  dailyBudgetUsd?: number;
  /** Face + personality (stored in the avatar JSON; the server merges them). */
  face?: EmployeeCharacter['face'];
  personality?: EmployeeCharacter['personality'];
  status?: 'active' | 'paused';
};

export type EmployeeTemplate = {
  key: EmployeeTemplateKey;
  name: string;
  title: string;
  avatar: EmployeeAvatar;
  job: string;
  duties: EmployeeDuty[];
};

export type EmployeeTemplates = { templates: EmployeeTemplate[]; icons: string[]; colors: string[]; defaultDailyBudgetUsd: number };
export type EmployeePeople = { members: Array<{ userId: string; name: string; role: string }>; teams: Array<{ id: string; name: string }> };

/** One avatar on a person's AI team strip. */
export type EmployeeCard = {
  id: string;
  name: string;
  title: string;
  avatar: EmployeeAvatar;
  character?: EmployeeCharacter;
  status: 'active' | 'paused';
  relation: 'boss' | 'member';
  unread: number;
  lastText: string;
  lastAt: string | null;
};

export type EmployeeMessage = {
  id: string;
  role: 'user' | 'assistant';
  kind: 'chat' | 'check_in' | 'audit' | 'report' | 'task';
  text: string;
  blocks: AssistantBlock[];
  createdAt: string;
  day?: string;
};

export type EmployeeThread = { employee: EmployeeCard; messages: EmployeeMessage[]; readOnly: boolean; canApprove: boolean };

export type EmployeeRun = {
  id: string;
  employeeId: string;
  dutyId: string | null;
  dutyKind: string;
  trigger: string;
  status: 'queued' | 'running' | 'waiting_approval' | 'waiting_device' | 'done' | 'failed' | 'budget' | 'stopped' | 'skipped';
  costUsd: number;
  startedAt: string;
  finishedAt: string | null;
  outcome: {
    summary?: string;
    text?: string;
    members?: Array<{ userId: string; name: string; note?: string }>;
    actions?: Array<{ tool: string; summary: string; ok: boolean }>;
    held?: Array<{ actionId: string; tool: string; summary: string }>;
    stopped?: string | null;
    skipped?: Array<{ userId: string; reason: string }>;
  };
  error: string | null;
};

export const EMPLOYEE_KEYS = {
  list: ['ai-employees', 'list'] as const,
  templates: ['ai-employees', 'templates'] as const,
  people: ['ai-employees', 'people'] as const,
  team: ['ai-employees', 'team'] as const,
  thread: (id: string, userId?: string | null) => ['ai-employees', 'thread', id, userId ?? 'me'] as const,
  runs: (id: string) => ['ai-employees', 'runs', id] as const,
};

export const AiEmployeesService = {
  list: () => api.get<{ employees: AiEmployee[] }>('/assistant/employees'),
  templates: () => api.get<EmployeeTemplates>('/assistant/employees/templates'),
  people: () => api.get<EmployeePeople>('/assistant/employees/people'),
  create: (body: EmployeeSetupInput) => api.post<AiEmployee>('/assistant/employees', body),
  update: (id: string, body: EmployeeSetupInput) => api.patch<AiEmployee>(`/assistant/employees/${id}`, body),
  pause: (id: string) => api.post<AiEmployee>(`/assistant/employees/${id}/pause`, {}),
  resume: (id: string) => api.post<AiEmployee>(`/assistant/employees/${id}/resume`, {}),
  remove: (id: string) => api.delete<{ ok: true }>(`/assistant/employees/${id}`),
  run: (id: string, body: { dutyId?: string; kind?: EmployeeDutyKind; text?: string }) => api.post<{ run: EmployeeRun }>(`/assistant/employees/${id}/run`, body),
  runs: (id: string) => api.get<{ runs: EmployeeRun[] }>(`/assistant/employees/${id}/runs`),
  /** The AI employees that work with me (the agent screen strip). */
  team: () => api.get<{ employees: EmployeeCard[] }>('/assistant/employees/team'),
  thread: (id: string, params?: { before?: string; limit?: number; userId?: string }) => api.get<EmployeeThread>(`/assistant/employees/${id}/thread`, params),
  send: (id: string, text: string) => api.post<{ messages: EmployeeMessage[] }>(`/assistant/employees/${id}/messages`, { text }),
  confirm: (id: string, actionId: string) => api.post<{ messages: EmployeeMessage[] }>(`/assistant/employees/${id}/confirm/${actionId}`, {}),
  cancel: (id: string, actionId: string) => api.post<{ messages: EmployeeMessage[] }>(`/assistant/employees/${id}/cancel/${actionId}`, {}),
};
