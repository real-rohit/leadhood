import api from '@/utils/api';

export const BCC = '/bot-command-center';

export type FeedEvent = {
  id: string;
  kind: 'ai_call' | 'tool_call' | 'run' | 'chat' | 'sales_bot' | 'thread' | 'watchdog';
  at: string;
  organizationId: string | null;
  employeeId: string | null;
  employeeName?: string | null;
  runId: string | null;
  title: string;
  detail?: string;
  status?: string | null;
  model?: string | null;
  provider?: string | null;
  tokens?: number;
  credits?: number;
  usd?: number;
  latencyMs?: number;
  threadId?: string | null;
  conversationId?: string | null;
};

export type Employee = {
  id: string;
  organizationId: string;
  organizationName: string;
  name: string;
  title: string;
  avatar: { icon?: string; color?: string; face?: Record<string, unknown> } | null;
  personality: string;
  preset: string | null;
  template: string | null;
  phase: string;
  status: string;
  stopped: boolean;
  dailyBudgetUsd: number;
  duties: Array<{ id: string; kind: string; at: string; days: string[]; on: boolean; text?: string | null }>;
  spend24hUsd: number;
  runs24h: number;
  failed24h: number;
  liveRun: { id: string; status: string; dutyKind: string; startedAt: string } | null;
  lastRun: { id: string; status: string; dutyKind: string; at: string; summary: string } | null;
  pendingHolds: number;
  openWakeups: number;
  nextWakeupAt: string | null;
  stuckTasks: number;
  memoryCount: number;
};

export type Overview = {
  employees: Employee[];
  organizations: Array<{ id: string; name: string }>;
  totals24h: { credits: number; usd: number; calls: number; tokens: number };
  feed: FeedEvent[];
  at: string;
};

export type RunDetail = {
  run: { id: string; status: string; trigger: string; dutyKind: string; costUsd: number; tokensUsed: number; stepsUsed: number; resumeCount: number; error: string | null; outcome: Record<string, unknown>; startedAt: string; finishedAt: string | null; instruction: string | null };
  employeeName: string;
  steps: Array<{ id: string; stepNo: number; callIdx: number; tool: string; tier: number; status: string; args: string; result: string; error: string | null; claimedAt: string; finishedAt: string | null }>;
  calls: Array<{ id: string; model: string; provider: string; op: string; tokens: number; credits: string | null; usd: string; latencyMs: number; finish: string | null; at: string }>;
  transcript: Array<{ role: string; text: string; tools: string[]; tool: string | null }>;
};

export type MemoryRow = { id: string; layer: string; subjectId: string | null; text: string; provenance: string; trusted: boolean; version: number; updatedAt: string };

export type Agent = { id: string; threadId: string; employeeId: string; name: string; personality: string; responsibility: string; look: { hue?: string }; expiresAt: string | null; status: string; createdAt: string };
export type Thread = { id: string; parentThreadId: string | null; organizationId: string; title: string; topic: string; status: string; createdAt: string; updatedAt: string };
export type ThreadListItem = Thread & { agents: Array<Pick<Agent, 'id' | 'name' | 'employeeId' | 'look' | 'expiresAt'>>; messages: number; pending: number };
export type ThreadMessage = { id: string; threadId: string; agentId: string | null; role: 'owner' | 'agent' | 'system'; text: string; runId: string | null; status: 'done' | 'pending' | 'failed'; createdAt: string; updatedAt: string };
export type ThreadDetail = { thread: Thread; path: Array<{ id: string; title: string }>; children: Thread[]; agents: Agent[]; messages: ThreadMessage[] };

export type CalendarItem = {
  kind: 'wakeup' | 'duty';
  id: string;
  employeeId: string;
  employeeName: string;
  organizationId: string;
  title: string;
  instruction?: string;
  status?: string;
  at: string;
  repeatEveryMinutes?: number | null;
  projected?: boolean;
  dutyKind?: string;
  paused?: boolean;
  firedRunId?: string | null;
};

export type RetryItem = {
  id: string;
  organizationId: string;
  employeeId: string;
  employeeName: string;
  runId: string;
  lastRunId: string | null;
  reason: 'usage_limit' | 'credits' | 'crash' | 'stuck' | 'provider' | 'other';
  detail: string;
  state: 'waiting' | 'retrying' | 'recovered' | 'gave_up' | 'needs_look';
  attempts: number;
  nextAt: string | null;
  history: Array<{ at: string; ok: boolean; note: string; runId?: string | null }>;
  createdAt: string;
  updatedAt: string;
};
export type WatchdogList = { settings: { enabled: boolean; since: string }; backoffMinutes: number[]; items: RetryItem[] };

export type TeamMember = { id: string; name: string; email: string; isSuperAdmin: boolean; isPlatformOwner: boolean; status: string; createdAt: string };

export const get = <T,>(url: string): Promise<T> => api.get<T>(`${BCC}${url}`);
export const post = <T,>(url: string, body?: unknown): Promise<T> => api.post<T>(`${BCC}${url}`, body ?? {});
export const patch = <T,>(url: string, body?: unknown): Promise<T> => api.patch<T>(`${BCC}${url}`, body ?? {});
export const put = <T,>(url: string, body?: unknown): Promise<T> => api.put<T>(`${BCC}${url}`, body ?? {});

export const fmtTime = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '');
export const fmtWhen = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '');
export const fmtUsd = (n: number | string | null | undefined) => `$${Number(n ?? 0).toFixed(Number(n ?? 0) < 1 ? 4 : 2)}`;
