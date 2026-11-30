import { api } from '../utils/api';

/**
 * Browser hands web page (/dashboard/browser-hands, WS8 Track D) → backend `/api/browser-hands/*`
 * (device-web.controller.ts). Members see their own devices, tasks and lookups; owner / admin see
 * everyone's and the settings. The same actions are on MCP with the same permissions.
 */

export type BrowserHandsWho = 'owner_admin' | 'managers' | 'all';
export type BrowserLookupSource = 'google' | 'justdial' | 'indiamart';
export const BROWSER_LOOKUP_SOURCES: BrowserLookupSource[] = ['google', 'justdial', 'indiamart'];

export interface BrowserHandsStatus {
  v2On: boolean;
  moduleOn: boolean;
  enabled: boolean;
  usable: boolean;
  employeesModuleOn: boolean;
  employeesUsable: boolean;
}

export type DeviceState = 'offline' | 'online' | 'attended';

export interface BrowserDevice {
  id: string;
  userId: string;
  name: string;
  extVersion: string;
  capabilities: Record<string, boolean>;
  lastSeenAt: string | null;
  lastPullAt: string | null;
  createdAt: string;
  revokedAt: string | null;
  revokeReason: string | null;
  state: DeviceState;
  sessionId: string | null;
}

export type BrowserTaskStatus = 'awaiting_start' | 'running' | 'done' | 'failed' | 'stopped' | 'declined' | 'expired';

export interface BrowserTask {
  taskId: string;
  userId: string;
  status: BrowserTaskStatus | string;
  goal: string;
  startUrl: string | null;
  sessionId: string | null;
  runId: string | null;
  runStatus: string | null;
  requestedByKind: string;
  requestedByUserId: string | null;
  resultText: string | null;
  expiresAt: string | null;
  createdAt: string;
}

export interface BrowserCommandView {
  idemKey: string;
  stepNo: number | null;
  callIdx: number | null;
  kind: string;
  tool: string | null;
  origin: string | null;
  status: string;
  error: string | null;
  message: string | null;
  holdId: string | null;
  screenshotId: string | null;
  createdAt: string;
  finishedAt: string | null;
}

export interface TextRefView {
  kind: string;
  params?: Record<string, unknown>;
}

export interface BrowserHoldView {
  id: string;
  tool: string;
  tier: number | string;
  status: string;
  decidedBy: string | null;
  decidedAt: string | null;
  preview: TextRefView | string | null;
  createdAt: string;
}

export interface BrowserRunStepView {
  stepNo: number;
  callIdx: number;
  tool: string;
  tier: number | string | null;
  status: string;
  holdId: string | null;
}

export interface BrowserTaskDetail {
  task: BrowserTask;
  commands: BrowserCommandView[];
  steps: BrowserRunStepView[];
  holds: BrowserHoldView[];
  screenshotIds: string[];
}

export interface BrowserHandsSettings {
  enabled: boolean;
  who: BrowserHandsWho;
  allowedOrigins: string[];
  approveEveryStepOrigins: string[];
  blockedOrigins: string[];
  debuggerAllowed: boolean;
  screenshots: 'steps' | 'holds_only';
  visionPerDay: number;
  lookup: {
    enabled: boolean;
    perDay: number;
    minGapSec: number;
    sources: BrowserLookupSource[];
    quietHours: { from: string; to: string };
    aiFallback: boolean;
  };
  employees: { enabled: boolean };
}

export interface BrowserHandsSettingsView {
  settings: BrowserHandsSettings;
  builtIn: {
    never: string[];
    guideOnly: string[];
    approveEveryStep: string[];
    ownApp: string[];
    lookupSources: string[];
  };
  employeesLocked: boolean;
}

/** The web page sends whole lists (it may replace them); any other field only when it changed. */
export type BrowserHandsSettingsPatch = Partial<Omit<BrowserHandsSettings, 'lookup' | 'employees'>> & {
  lookup?: Partial<Omit<BrowserHandsSettings['lookup'], 'quietHours'>> & {
    quietHours?: Partial<BrowserHandsSettings['lookup']['quietHours']>;
  };
  employees?: Partial<BrowserHandsSettings['employees']>;
};

/** The ranges the backend clamps to (device-settings.util.ts BROWSER_HANDS_LIMITS). */
export const BROWSER_HANDS_LIMITS = {
  allowedOrigins: 50,
  approveEveryStepOrigins: 50,
  blockedOrigins: 100,
  visionPerDay: { min: 0, max: 500 },
  lookupPerDay: { min: 10, max: 300 },
  lookupMinGapSec: { min: 45, max: 600 },
  /** The lookup adds 0–45 s of random wait to each gap. */
  lookupJitterSec: 45,
} as const;

export type LookupStatus = 'awaiting_start' | 'running' | 'paused' | 'done' | 'stopped' | 'failed';

export interface LookupJob {
  jobId: string;
  userId: string;
  datasetId: string;
  datasetKey: string | null;
  nameColumn: string;
  cityColumn: string | null;
  extraColumns: string[];
  sources: string[];
  status: LookupStatus | string;
  pauseReason: string | null;
  perDay: number;
  minGapSec: number;
  limitRows: number | null;
  doneCount: number;
  foundCount: number;
  failedCount: number;
  nextAt: string | null;
  createdAt: string;
  finishedAt: string | null;
}

export interface LookupJobRequest {
  datasetKey: string;
  nameColumn: string;
  cityColumn?: string;
  extraColumns?: string[];
  sources?: BrowserLookupSource[];
  limitRows?: number;
  userId?: string;
}

export interface CaptureDatasetSummary {
  key: string;
  label: string;
  site: string | null;
  columns: string[];
  rowCount: number;
}

export interface ScreenshotUrl {
  url: string | null;
  expiresInSeconds: number;
  blurredFields: number;
  origin: string | null;
}

const BASE = '/browser-hands';
const id = (v: string) => encodeURIComponent(v);
const clean = (q: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(q).filter(([, v]) => v !== undefined && v !== null && v !== ''));

export const BrowserHandsService = {
  status: () => api.get<BrowserHandsStatus>(`${BASE}/status`),

  devices: (q: { userId?: string | null; includeRevoked?: boolean } = {}) =>
    api.get<{ devices: BrowserDevice[] }>(`${BASE}/devices`, clean({ userId: q.userId, includeRevoked: q.includeRevoked ? 'true' : undefined })),
  disconnectDevice: (deviceId: string) =>
    api.post<{ deviceId: string; disconnected: boolean }>(`${BASE}/devices/${id(deviceId)}/disconnect`, {}),

  tasks: (q: { status?: string | null; days?: number | null; userId?: string | null } = {}) =>
    api.get<{ tasks: BrowserTask[] }>(`${BASE}/tasks`, clean(q)),
  requestTask: (body: { goal: string; startUrl?: string; userId?: string }) =>
    api.post<{ taskId: string; status: string; expiresAt: string | null }>(`${BASE}/tasks`, clean(body)),
  task: (taskId: string) => api.get<BrowserTaskDetail>(`${BASE}/tasks/${id(taskId)}`),
  stopTask: (taskId: string) => api.post<{ taskId: string; stopped: boolean }>(`${BASE}/tasks/${id(taskId)}/stop`, {}),

  screenshotUrl: (screenshotId: string) => api.get<ScreenshotUrl>(`${BASE}/screenshots/${id(screenshotId)}/url`),
  /** The image itself (local disk storage has no signed link). */
  screenshotImage: (screenshotId: string) =>
    api.get<Blob>(`${BASE}/screenshots/${id(screenshotId)}/image`, undefined, { responseType: 'blob' }),

  settings: () => api.get<BrowserHandsSettingsView>(`${BASE}/settings`),
  updateSettings: (patch: BrowserHandsSettingsPatch) =>
    api.patch<{ settings: BrowserHandsSettings }>(`${BASE}/settings`, patch),

  lookupJobs: (q: { status?: string | null; userId?: string | null } = {}) =>
    api.get<{ jobs: LookupJob[] }>(`${BASE}/lookup/jobs`, clean(q)),
  createLookupJob: (body: LookupJobRequest) => api.post<LookupJob>(`${BASE}/lookup/jobs`, clean(body as unknown as Record<string, unknown>)),
  startLookup: (jobId: string) => api.post<LookupJob>(`${BASE}/lookup/jobs/${id(jobId)}/start`, {}),
  pauseLookup: (jobId: string) => api.post<LookupJob>(`${BASE}/lookup/jobs/${id(jobId)}/pause`, {}),
  resumeLookup: (jobId: string) => api.post<LookupJob>(`${BASE}/lookup/jobs/${id(jobId)}/resume`, {}),
  cancelLookup: (jobId: string) => api.post<LookupJob>(`${BASE}/lookup/jobs/${id(jobId)}/cancel`, {}),

  /** Data sets (rows read from list pages) a lookup can fill. */
  datasets: () => api.get<{ items: CaptureDatasetSummary[] }>('/capture/datasets'),
};

export const BROWSER_HANDS_KEYS = {
  status: ['browser-hands', 'status'] as const,
  devices: (userId: string | null, includeRevoked: boolean) => ['browser-hands', 'devices', userId, includeRevoked] as const,
  tasks: (status: string | null, days: number, userId: string | null) => ['browser-hands', 'tasks', status, days, userId] as const,
  task: (taskId: string) => ['browser-hands', 'task', taskId] as const,
  settings: ['browser-hands', 'settings'] as const,
  lookup: (status: string | null, userId: string | null) => ['browser-hands', 'lookup', status, userId] as const,
  screenshot: (screenshotId: string) => ['browser-hands', 'screenshot', screenshotId] as const,
};
