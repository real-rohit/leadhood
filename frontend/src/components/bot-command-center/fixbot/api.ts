import api from '@/utils/api';

const FX = '/bot-command-center/fixbot';

export type Presence = 'working' | 'idle' | 'paused' | 'limited' | 'offline';

export type FxJob = {
  id: string;
  root: string;
  parentId: string | null;
  kind: string;
  status: string;
  topic: string | null;
  result: string | null;
  model: string | null;
  costUsd: number;
  tokensIn: number;
  tokensOut: number;
  steps: number;
  startedAt: string | null;
  endedAt: string | null;
  lastEventAt: string | null;
};

export type FxEvent = {
  id: number;
  jobId: string;
  root: string;
  topic: string | null;
  seq: number;
  at: string | null;
  kind: 'start' | 'thinking' | 'text' | 'tool_use' | 'tool_result' | 'limit' | 'result' | string;
  tool: string | null;
  title: string | null;
  body: string | null;
  model: string | null;
  tokens: number | null;
  agent: string | null;
};

export type FxThreadItem = {
  id: string;
  parentId: string | null;
  forkJobId: string | null;
  title: string;
  via: string;
  status: string;
  jobs: number;
  running: boolean;
  lastStatus: string | null;
  lastResult: string | null;
  costUsd: number;
  steps: number;
  agents: number;
  pending: number;
  activeAt: string | null;
  createdAt: string | null;
};

export type FxQueueItem = { root: string | null; resumeOf: string | null; topic: string; reason: string; notBefore: string | null; messages: number };
export type FxRetry = { root: string; n: number; state: string; reason?: string; lastJob?: string; at?: string; nextAt?: string };

export type FxOverview = {
  presence: Presence;
  heartbeatAt: string | null;
  pusherAt: string | null;
  paused: boolean;
  limitUntil: string | null;
  queue: FxQueueItem[];
  retries: FxRetry[];
  runningNow: Array<{ id: string; kind: string; topic: string; startedAt: string }>;
  running: FxJob[];
  threads: FxThreadItem[];
  totals24h: { jobs: number; fixed: number; failed: number; costUsd: number; tokensOut: number; steps: number };
  schedules: { count: number; next: string | null };
  agents: number;
  memoryNotes: number;
  at: string;
};

export type FxAgent = {
  id: string;
  threadId: string;
  name: string;
  personality: string;
  responsibility: string;
  hue: string;
  expiresAt: string | null;
  status: 'active' | 'retired' | 'expired' | string;
  createdBy: string | null;
  createdAt: string | null;
};

export type FxSchedule = {
  id: string;
  threadId: string | null;
  threadTitle: string | null;
  title: string;
  instruction: string;
  runAt: string | null;
  repeatMinutes: number | null;
  status: string;
  createdVia: string;
  createdBy: string | null;
  firedAt: string | null;
  firedJobId: string | null;
};

export type FxThreadDetail = {
  thread: { id: string; parentId: string | null; forkJobId: string | null; title: string; via: string; status: string; createdAt: string | null };
  path: Array<{ id: string; title: string }>;
  children: Array<{ id: string; title: string; forkJobId: string | null; createdAt: string | null }>;
  jobs: FxJob[];
  agents: FxAgent[];
  messages: Array<{ id: string; kind: string; text: string; by: string | null; status: string; result: string | null; createdAt: string | null }>;
  schedules: FxSchedule[];
  events: FxEvent[];
};

export type FxMemoryItem = { path: string; kind: 'memory' | 'prompt' | string; title: string | null; size: number; preview: string; updatedAt: string | null };

export const fx = {
  get: <T,>(url: string): Promise<T> => api.get<T>(`${FX}${url}`),
  post: <T,>(url: string, body?: unknown): Promise<T> => api.post<T>(`${FX}${url}`, body ?? {}),
  patch: <T,>(url: string, body?: unknown): Promise<T> => api.patch<T>(`${FX}${url}`, body ?? {}),
  put: <T,>(url: string, body?: unknown): Promise<T> => api.put<T>(`${FX}${url}`, body ?? {}),
};

export const errText = (e: unknown) => {
  const x = e as { response?: { data?: { message?: string | string[] } }; message?: string };
  const m = x?.response?.data?.message ?? x?.message;
  return Array.isArray(m) ? m.join(', ') : m || '';
};

/** "12s", "4m", "3h 10m", "2d". */
export function ago(iso: string | null | undefined, now = Date.now()): string {
  if (!iso) return '—';
  const s = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 48) return `${h}h ${m % 60}m`;
  return `${Math.floor(h / 24)}d`;
}

/** Time left until iso: "in 12m", or null when it is past. */
export function until(iso: string | null | undefined, now = Date.now()): string | null {
  if (!iso) return null;
  const s = Math.round((new Date(iso).getTime() - now) / 1000);
  if (s <= 0) return null;
  return ago(new Date(now - s * 1000).toISOString(), now);
}

export const clock = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '');
export const when = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '');
export const usd = (n: number) => `$${(n || 0).toFixed(n >= 100 ? 0 : 2)}`;
export const compact = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}k` : String(Math.round(n || 0)));
export const shortModel = (m: string | null | undefined) => (m ? m.replace(/^claude-/, '').replace(/-\d{8}$/, '') : '—');
