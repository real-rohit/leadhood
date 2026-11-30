import { api } from '../utils/api';

export type HealthCheckStatus = 'pass' | 'fail' | 'unknown';
export type HealthOverall = 'ok' | 'warn' | 'critical';

export interface AgentHealthCheckItem {
  id: string;
  status: HealthCheckStatus;
  reason: string | null;
}

export interface AgentHealthRow {
  userId: string;
  name: string;
  email: string;
  overall: HealthOverall;
  gateReady?: boolean;
  checks: AgentHealthCheckItem[];
  meta: {
    appVersion: string | null;
    buildNumber: number | null;
    platform: string | null;
    healthReportedAt: string | null;
    folderHint: string | null;
    autoUpload: boolean | null;
    uploadsWaiting: number | null;
    uploadsFailed: number | null;
    unmatchedCount: number | null;
    lastUploadedAt: string | null;
    deviceLabel: string | null;
    liveStatus: 'active' | 'background' | 'away' | 'offline' | 'unreported';
    presenceAt: string | null;
    journalSyncedAt: string | null;
    journalRowsSent: number | null;
    journalRowsDropped: number | null;
    journalLastError: string | null;
    recordingScannedAt: string | null;
    recordingFilesSeen: number | null;
    /** Default dialer package; null on older app builds. */
    defaultDialer?: string | null;
    /** Latest CRM action (message sent, lead activity, task done). */
    lastActivityAt?: string | null;
    permissions?: Record<string, boolean> | null;
    folder?: string | null;
    skipDeviceHealthGate?: boolean;
  };
}

/** One report the phone sent (upload timing, queue health, errors…). */
export interface MobileDiagnostic {
  id: string;
  kind: string;
  appBuild: number | null;
  deviceLabel: string | null;
  payload: Record<string, any>;
  createdAt: string;
}

export interface AgentHealthResponse {
  minMobileBuildNumber: number;
  allowedVersionCodes?: number[];
  playStoreUrl?: string;
  generatedAt: string;
  agents: AgentHealthRow[];
}

export const CHECK_LABELS: Record<string, string> = {
  recordingFolderSet: 'Call recordings folder',
  autoUploadOn: 'Auto-upload recordings',
  permissionsOk: 'Device permissions',
  monitorOk: 'Call monitor',
  callLogPermission: 'Call log access',
  batteryExempt: 'Battery optimisation off',
  folderReadable: 'Folder readable on phone',
  recordingSupported: 'Phone can record calls (not Google Phone)',
  uploadsFlowing: 'Recording uploads',
  healthFresh: 'App health report',
  appUpToDate: 'App version',
  dailyCommitCalls: 'Today’s call target commit',
  dailyCommitTasks: 'Today’s task target commit',
  activityOk: 'Recent Leadhood activity',
};

const AgentHealthService = {
  getHealth: () => api.get<AgentHealthResponse>('agent-health'),
  getDiagnostics: (agentId: string, limit = 60) =>
    api.get<{ items: MobileDiagnostic[] }>('agent-health/diagnostics', { agentId, limit }),
};

export default AgentHealthService;
