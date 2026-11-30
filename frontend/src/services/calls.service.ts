import { api } from '../utils/api';
import dayjs from 'dayjs';

export interface CallsAgentMetric {
  agentId: string;
  agentName: string;
  callsCount: number;
  leadsContactedCount?: number;
  recordingsCount: number;
  totalDurationSeconds: number;
  avgDurationSeconds: number | null;
  timedCallsCount: number;
  nonCrmCallsCount?: number;
  incomingCallsCount?: number;
  outgoingCallsCount?: number;
  connectedCallsCount?: number;
  notConnectedCallsCount?: number;
  uniquePhonesCount?: number;
  journalCallsCount?: number;
  crmWithoutRecordingCount?: number;
}

export interface CallsDayMetric {
  day: string;
  callsCount: number;
  recordingsCount: number;
  totalDurationSeconds: number;
  avgDurationSeconds: number | null;
  topAgentId: string | null;
  topAgentName: string | null;
  topAgentCalls: number;
}

export interface CallsSummary {
  range: { from: string; to: string };
  totals: {
    callsCount: number;
    leadsContactedCount?: number;
    recordingsCount: number;
    agentsWithCalls: number;
    totalDurationSeconds: number;
    timedCallsCount: number;
    avgDurationSeconds: number | null;
    nonCrmCallsCount?: number;
    incomingCallsCount?: number;
    outgoingCallsCount?: number;
    connectedCallsCount?: number;
    notConnectedCallsCount?: number;
    uniquePhonesCount?: number;
    journalCallsCount?: number;
    crmWithoutRecordingCount?: number;
  };
  agents: CallsAgentMetric[];
  peakHours: number[];
  byDay: CallsDayMetric[];
}

export interface CallLogItem {
  id: string;
  activityId?: string | null;
  noteId?: string | null;
  leadId: string | null;
  leadName: string;
  leadPhone: string | null;
  agentId: string | null;
  agentName: string;
  description: string;
  createdAt: string;
  calledAt: string | null;
  startedAt: string | null;
  endedAt: string | null;
  durationSeconds: number | null;
  conversationId: string | null;
  fileName: string | null;
  mediaUrl: string | null;
  storageKey: string | null;
  mediaType: string | null;
  summary: string | null;
  transcript: string | null;
  hasRecording: boolean;
  callDirection?: string | null;
  phone?: string | null;
  isCrm?: boolean;
  isConnected?: boolean;
  isUnique?: boolean;
  disposition?: string | null;
  reasonCode?: string | null;
  recordingStatus?: string | null;
}

export interface CallsListResponse {
  range: { from: string; to: string };
  pagination: { page: number; limit: number; total: number };
  items: CallLogItem[];
}

export function formatCallDuration(seconds: number | null | undefined): string {
  if (seconds == null || !Number.isFinite(seconds) || seconds < 0) return '—';
  if (seconds === 0) return '0s';
  const total = Math.round(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${s.toString().padStart(2, '0')}s`;
  return `${s}s`;
}

/** 0–23 hour → compact 12h IST label (12a, 1a … 12p, 1p). */
export function formatHourLabel12(hour: number): string {
  const h = ((Math.round(hour) % 24) + 24) % 24;
  if (h === 0) return '12a';
  if (h < 12) return `${h}a`;
  if (h === 12) return '12p';
  return `${h - 12}p`;
}

/** Full tooltip label for an IST hour bucket. */
export function formatHourTooltip12(hour: number): string {
  const h = ((Math.round(hour) % 24) + 24) % 24;
  const suffix = h < 12 ? 'AM' : 'PM';
  const display = h % 12 === 0 ? 12 : h % 12;
  return `${display}:00 ${suffix} IST`;
}

export const CALL_DURATION_FILTER_OPTIONS = [
  { value: 'all', label: 'All durations' },
  { value: 'gte30', label: '30s or more' },
  { value: 'gte60', label: '1 min or more' },
  { value: 'gte120', label: '2 min or more' },
  { value: 'gte300', label: '5 min or more' },
];

export function durationFilterLabel(value?: string | null): string | null {
  if (!value || value === 'all') return null;
  return (
    CALL_DURATION_FILTER_OPTIONS.find((o) => o.value === value)?.label ?? null
  );
}

export function parseStoredCallDuration(raw: unknown): number | null {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
    return Math.round(raw);
  }
  if (typeof raw === 'string' && raw.trim()) {
    const n = Number(raw.replace(/[^\d]/g, ''));
    if (Number.isFinite(n) && n > 0) return Math.round(n);
  }
  return null;
}

export function matchesDurationFilter(
  seconds: number | null | undefined,
  bucket?: string | null,
): boolean {
  const min =
    bucket === 'gte30'
      ? 30
      : bucket === 'gte60'
        ? 60
        : bucket === 'gte120'
          ? 120
          : bucket === 'gte300'
            ? 300
            : null;
  if (min == null) return true;
  if (seconds == null || !Number.isFinite(seconds) || seconds <= 0) return false;
  return seconds >= min;
}

/**
 * OEM filenames look like `call_7313…_20260811_112927.mp3` — the stamp is
 * device-local wall clock. Prefer it for display when present so we don't
 * show a UTC-shifted time from naive ISO strings stored by older uploads.
 */
export function parseCallStampFromFileName(
  fileName?: string | null,
): Date | null {
  if (!fileName) return null;
  const m = fileName.match(/(?:^|_)(\d{8})_(\d{6})(?:\D|$)/);
  if (!m) return null;
  const y = Number(m[1].slice(0, 4));
  const mo = Number(m[1].slice(4, 6));
  const d = Number(m[1].slice(6, 8));
  const hh = Number(m[2].slice(0, 2));
  const mm = Number(m[2].slice(2, 4));
  const ss = Number(m[2].slice(4, 6));
  if (![y, mo, d, hh, mm, ss].every((n) => Number.isFinite(n))) return null;
  const dt = new Date(y, mo - 1, d, hh, mm, ss);
  return Number.isNaN(dt.getTime()) ? null : dt;
}

/** Best display instant for a call row in the browser's local timezone. */
export function resolveCallDisplayDate(call: {
  fileName?: string | null;
  calledAt?: string | null;
  createdAt?: string | Date | null;
}): Date {
  const fromFile = parseCallStampFromFileName(call.fileName);
  if (fromFile) return fromFile;
  const raw = call.calledAt || call.createdAt;
  if (!raw) return new Date();
  const dt = new Date(raw);
  return Number.isNaN(dt.getTime()) ? new Date() : dt;
}

/** Browser-local 12-hour timestamp for call feed rows. */
export function formatCallLocalDateTime(value: Date | string): string {
  return dayjs(value).format('DD MMM YYYY, h:mm A');
}

export const CallsService = {
  /** Non-CRM call → lead; the number's earlier calls and recordings follow. */
  createLeadFromCall: (callId: string, name?: string) =>
    api.post<{ leadId: string; conversationId: string | null; moved: number; linked: number }>(
      `inbox/calls/${callId}/create-lead`,
      name?.trim() ? { name: name.trim() } : {},
    ),

  getSummary: (
    from: string,
    to: string,
    agentId?: string,
    durationBucket?: string | null,
  ) =>
    api.get<CallsSummary>('agent-reports/calls/summary', {
      from,
      to,
      ...(agentId ? { agentId } : {}),
      ...(durationBucket && durationBucket !== 'all'
        ? { durationBucket }
        : {}),
    }),

  getCalls: (params: {
    from: string;
    to: string;
    agentId?: string;
    page?: number;
    limit?: number;
    hasRecording?: boolean;
    search?: string;
    durationBucket?: string | null;
    direction?: string | null;
    isCrm?: boolean;
    connected?: boolean;
    unique?: boolean;
    leadId?: string | null;
    conversationId?: string | null;
  }) =>
    api.get<CallsListResponse>('agent-reports/calls', {
      from: params.from,
      to: params.to,
      ...(params.leadId ? { leadId: params.leadId } : {}),
      ...(params.conversationId ? { conversationId: params.conversationId } : {}),
      ...(params.agentId ? { agentId: params.agentId } : {}),
      ...(params.page ? { page: params.page } : {}),
      ...(params.limit ? { limit: params.limit } : {}),
      ...(params.search?.trim() ? { search: params.search.trim() } : {}),
      ...(params.hasRecording === true
        ? { hasRecording: 'true' }
        : params.hasRecording === false
          ? { hasRecording: 'false' }
          : {}),
      ...(params.durationBucket && params.durationBucket !== 'all'
        ? { durationBucket: params.durationBucket }
        : {}),
      ...(params.direction ? { direction: params.direction } : {}),
      ...(params.isCrm === true
        ? { isCrm: 'true' }
        : params.isCrm === false
          ? { isCrm: 'false' }
          : {}),
      ...(params.connected === true
        ? { connected: 'true' }
        : params.connected === false
          ? { connected: 'false' }
          : {}),
      ...(params.unique === true ? { unique: 'true' } : {}),
    }),

  deleteNote: (noteId: string) =>
    api.delete<{ ok: boolean }>(`/inbox/call-recordings/${noteId}`),

  deleteByActivity: (activityId: string) =>
    api.delete<{ ok: boolean }>(`/inbox/call-recordings/by-activity/${activityId}`),

  repairMismatches: (body?: {
    dryRun?: boolean;
    limit?: number;
    phone?: string;
  }) =>
    api.post<{
      dryRun: boolean;
      scanned: number;
      fixed: number;
      items: Array<{
        noteId: string;
        fileName: string | null;
        filePhone: string | null;
        action: string;
        fromPhone?: string | null;
        toConversationId?: string | null;
      }>;
    }>('/inbox/call-recordings/repair-mismatches', body || {}),
};

export default CallsService;
